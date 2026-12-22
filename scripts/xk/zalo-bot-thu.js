#!/usr/bin/env node
/**
 * Kiểm khả thi bot Zalo (Zalo Bot Platform) cho thông báo nhóm XECA Kho vận — bước A.
 * Không đụng cơ sở dữ liệu hay cấu hình XECA; chỉ gọi API bot Zalo.
 *
 *   export ZALO_BOT_TOKEN='...'            # anh tự đặt trong Terminal, không ghi vào tệp
 *   node scripts/xk/zalo-bot-thu.js me
 *   node scripts/xk/zalo-bot-thu.js nhom [số_giây_chờ_mỗi_lần]
 *   node scripts/xk/zalo-bot-thu.js gui <chat_id> "<nội dung>"
 *
 * Mã bot chỉ đọc từ biến môi trường ZALO_BOT_TOKEN; không in ra, không ghi tệp. Mọi thông báo
 * lỗi đều được che mã bot (phòng khi thư viện mạng chèn địa chỉ gọi vào lỗi).
 *
 * Theo tài liệu https://bot.zaloplatforms.com/docs/ (đọc 22/12/2026):
 *  - Địa chỉ: https://bot-api.zaloplatforms.com/bot<MÃ_BOT>/<tênHàm>, nhận POST JSON.
 *  - getUpdates: chỉ có tham số timeout (giây, mặc định 30); result là MỘT sự kiện
 *    {event_name, message{message_id, date, from{id, display_name}, chat{id, chat_type}, text}},
 *    không có offset / update_id. Không có sự kiện mới trong thời gian chờ → mã lỗi 408.
 *    Đang đặt webhook thì getUpdates không chạy (phải deleteWebhook trước).
 *  - Trong nhóm (Beta), bot chỉ nhận tin nhắc tên bot (@ chọn từ danh sách) hoặc tin trả lời tin của bot.
 */
'use strict';
/* global AbortSignal */

const API = process.env.ZALO_BOT_API || 'https://bot-api.zaloplatforms.com'; // ZALO_BOT_API: chỉ để thử với máy chủ giả
const TOKEN = (process.env.ZALO_BOT_TOKEN || '').trim();

const MA_LOI = {
  400: 'yêu cầu sai: thiếu hoặc sai tham số',
  401: 'mã bot sai hoặc hết hạn (đặt lại mã bot?)',
  403: 'lỗi hệ thống Zalo, thử lại sau',
  404: 'sai đường dẫn hoặc tên hàm',
  408: 'hết thời gian chờ, không có sự kiện mới',
  410: 'chat_id không hợp lệ',
  422: 'bot không được phép gửi tới chat_id này',
  423: 'nội dung có từ nhạy cảm / bị cấm',
  429: 'hết hạn mức tin trong tháng của bot',
  503: 'Zalo đang bảo trì, thử lại sau',
};

/** Che mã bot trong mọi chuỗi trước khi in. */
function che(s){
  let out = String(s);
  if (TOKEN) out = out.split(TOKEN).join('***');
  return out;
}

class ZaloLoi extends Error {
  constructor(code, description){
    super(`Zalo báo lỗi ${code}${MA_LOI[code] ? ' (' + MA_LOI[code] + ')' : ''}${description ? ': ' + description : ''}`);
    this.code = code;
  }
}

async function goi(ham, thamSo = {}, choGiay = 20){
  let res;
  try {
    res = await fetch(`${API}/bot${TOKEN}/${ham}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(thamSo),
      signal: AbortSignal.timeout((choGiay + 15) * 1000),
    });
  } catch (e){
    const nguyenNhan = e && e.cause ? ` — ${e.cause.code || e.cause.message || e.cause}` : '';
    throw new Error(che(`Không gọi được máy chủ Zalo (${ham}): ${e.message}${nguyenNhan}`));
  }
  const raw = await res.text();
  let body;
  try { body = JSON.parse(raw); } catch {
    throw new Error(che(`Zalo trả về không phải JSON (HTTP ${res.status}) cho ${ham}: ${raw.slice(0, 200)}`));
  }
  if (!body || body.ok !== true){
    const code = Number((body && body.error_code) || res.status);
    throw new ZaloLoi(code, che((body && body.description) || ''));
  }
  return body.result;
}

function dau(s, n){
  const kt = Array.from(String(s == null ? '' : s).replace(/\s+/g, ' '));
  return kt.length > n ? kt.slice(0, n).join('') + '…' : kt.join('');
}

function thoiGian(ms){
  if (!ms) return '';
  return new Date(Number(ms)).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
}

async function lenhMe(){
  const r = await goi('getMe');
  console.log('Bot Zalo trả lời getMe:');
  console.log(`  id bot           : ${r.id ?? '(không có)'}`);
  console.log(`  tên tài khoản    : ${r.account_name ?? r.display_name ?? r.name ?? '(không có)'}`);
  console.log(`  loại tài khoản   : ${r.account_type ?? '(không có)'}`);
  console.log(`  vào nhóm được    : ${r.can_join_groups === true ? 'CÓ' : r.can_join_groups === false ? 'KHÔNG (can_join_groups=false)' : '(không rõ)'}`);
  const khac = Object.keys(r).filter(k => !['id', 'account_name', 'account_type', 'can_join_groups'].includes(k));
  if (khac.length) console.log(`  trường khác      : ${khac.map(k => `${k}=${che(JSON.stringify(r[k]))}`).join(', ')}`);
}

async function lenhNhom(choGiay){
  // Đang có webhook thì getUpdates không chạy: báo rõ, không tự xoá webhook.
  try {
    const wh = await goi('getWebhookInfo');
    if (wh && wh.url){
      console.log(`Bot đang đặt webhook (${che(wh.url)}) — getUpdates sẽ không chạy. Dừng. Muốn thử thì phải gọi deleteWebhook trước (hỏi lại trước khi làm).`);
      process.exitCode = 2;
      return;
    }
  } catch (e){
    console.log(`(Không đọc được thông tin webhook: ${e.message} — vẫn thử getUpdates.)`);
  }

  console.log(`Đang nhận tin chờ (mỗi lần chờ tối đa ${choGiay} giây; dừng khi không còn tin mới)…`);
  const suKien = [];
  const daThay = new Set();
  for (let lan = 0; lan < 30; lan++){
    let r;
    try {
      r = await goi('getUpdates', { timeout: String(choGiay) }, choGiay);
    } catch (e){
      if (e instanceof ZaloLoi && e.code === 408) break; // không còn tin mới
      throw e;
    }
    const ds = Array.isArray(r) ? r : (r ? [r] : []);
    if (!ds.length) break;
    let moi = 0;
    for (const ev of ds){
      const m = (ev && ev.message) || {};
      const khoa = m.message_id || JSON.stringify(ev);
      if (daThay.has(khoa)) continue;
      daThay.add(khoa);
      suKien.push(ev);
      moi++;
    }
    if (!moi) break; // Zalo trả lại tin cũ → coi như hết
  }

  const nhom = new Map();
  let rieng = 0;
  for (const ev of suKien){
    const m = (ev && ev.message) || {};
    const chat = m.chat || {};
    if (chat.chat_type !== 'GROUP'){ rieng++; continue; }
    if (!nhom.has(chat.id)) nhom.set(chat.id, []);
    nhom.get(chat.id).push({
      luc: thoiGian(m.date),
      nguoiGui: (m.from && m.from.display_name) || '(không tên)',
      tin: m.text != null ? dau(m.text, 30) : `[${ev.event_name || m.message_type || 'không có chữ'}]`,
    });
  }

  console.log(`Nhận được ${suKien.length} sự kiện: ${suKien.length - rieng} trong nhóm, ${rieng} nhắn riêng.`);
  if (!nhom.size){
    console.log('Không thấy cuộc trò chuyện nhóm nào (chat_type GROUP).');
    console.log('→ Vào nhóm Zalo, gõ @ rồi CHỌN "Bot XECA kho vận" trong danh sách hiện ra, gửi một tin ngắn, rồi chạy lại lệnh này.');
    console.log('  (Tin có thể đã được nhận ở lần chạy trước và không trả lại lần nữa.)');
    return;
  }
  for (const [id, tins] of nhom){
    console.log(`\nNHÓM chat.id = ${id}`);
    for (const t of tins) console.log(`  ${t.luc}  ${t.nguoiGui}: ${t.tin}`);
  }
  console.log('\nGửi thử: node scripts/xk/zalo-bot-thu.js gui <chat.id ở trên> "Tin thử XECA Kho vận"');
}

async function lenhGui(chatId, noiDung){
  if (!chatId || noiDung == null){
    console.error('Cách dùng: node scripts/xk/zalo-bot-thu.js gui <chat_id> "<nội dung>"');
    process.exitCode = 1;
    return;
  }
  const doDai = String(noiDung).length;
  if (doDai < 1 || doDai > 2000){
    console.error(`Nội dung phải dài 1–2000 ký tự (đang ${doDai}).`);
    process.exitCode = 1;
    return;
  }
  const r = await goi('sendMessage', { chat_id: String(chatId), text: String(noiDung) });
  console.log(`Zalo nhận tin: message_id=${r && r.message_id}, lúc ${thoiGian(r && r.date)}.`);
  console.log('→ Mở nhóm Zalo xem tin có hiện không.');
}

async function main(){
  const [lenh, ...thamSo] = process.argv.slice(2);
  if (!lenh || !['me', 'nhom', 'gui'].includes(lenh)){
    console.log('Lệnh: me | nhom [số_giây_chờ] | gui <chat_id> "<nội dung>"');
    process.exitCode = 1;
    return;
  }
  if (!TOKEN){
    console.error("Chưa có mã bot. Chạy trước: export ZALO_BOT_TOKEN='...' (trong cùng cửa sổ Terminal).");
    process.exitCode = 1;
    return;
  }
  if (lenh === 'me') return lenhMe();
  if (lenh === 'nhom'){
    const giay = Math.min(Math.max(parseInt(thamSo[0], 10) || 10, 1), 60);
    return lenhNhom(giay);
  }
  return lenhGui(thamSo[0], thamSo.slice(1).join(' ') || undefined);
}

main().catch(e => {
  console.error(che(e && e.message ? e.message : e));
  process.exitCode = 1;
});
