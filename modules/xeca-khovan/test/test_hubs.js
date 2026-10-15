const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {geoFor, partiesFor, upsertHub} = require('../lib/hubs');

const SN = {id: 'h1', code: 'XECA_SN', name: 'Kho Nghi Lộc', partner: 'Sao Nghệ', address: 'Nghi Lộc, Nghệ An',
    lat: '18.83', lng: '105.62', station_name: 'VP bến Nước Ngầm', station_lat: '20.96', station_lng: '105.84', radius_m: 300,
    receiver_name: 'Kho Sao Nghệ', receiver_id_no: '2901234567', carrier_name: 'Công ty TNHH Sao Nghệ', route: 'Hà Nội → Nghệ An'};
const VM = {id: 'h2', code: 'VM_HUB', name: 'Kho Văn Minh', partner: 'Văn Minh', address: 'Thanh Hoá', lat: null, lng: null};
const SENDER = {name: 'Công ty BTCOM', address: 'Hà Nội', id_no: '0101234567', phone: '024'};

describe('Kho trung chuyển — geofence theo hub (ADR XK-0006)', () => {
    it('should use the hub station (b8) and warehouse (b11) coordinates and radius', () => {
        assert.deepEqual(geoFor(SN), {station: {lat: 20.96, lng: 105.84}, warehouse: {lat: 18.83, lng: 105.62}, radius_m: 300, hub_name: 'Kho Nghi Lộc'});
    });

    it('should NOT borrow coordinates from elsewhere when the hub has none (no geofence instead)', () => {
        const g = geoFor(VM);
        assert.equal(g.station, null);
        assert.equal(g.warehouse, null);
        assert.equal(g.radius_m, 500);
    });
});

describe('Kho trung chuyển — tờ khai theo hub', () => {
    it('should take receiver / carrier / route from the hub and the sender from settings', () => {
        const p = partiesFor(SN, SENDER);
        assert.equal(p.sender.id_no, '0101234567');
        assert.equal(p.receiver.id_no, '2901234567');
        assert.equal(p.carrier.name, 'Công ty TNHH Sao Nghệ');
        assert.equal(p.route, 'Hà Nội → Nghệ An');
    });

    it('should never print another partner legal data for a hub without its own (Văn Minh ≠ Sao Nghệ)', () => {
        const p = partiesFor(VM, SENDER);
        assert.equal(p.receiver.name, 'Kho Văn Minh');
        assert.equal(p.receiver.id_no, '');
        assert.equal(p.carrier.name, 'Nhà xe Văn Minh');
        assert.equal(p.route, '');
    });
});

describe('Kho trung chuyển — ingest', () => {
    it('should upsert only Lilog-owned fields (code/name/partner/address/lat/lng), never ops-entered ones', async () => {
        const calls = [];
        const client = {query: async (sql, params) => { calls.push({sql, params}); return {rows: [{id: 'h1'}]}; }};
        assert.equal(await upsertHub(client, {code: 'XECA_SN', name: 'Kho Nghi Lộc', partner: 'Sao Nghệ', lat: 18.83, lng: 105.62}), 'h1');
        const sql = calls[0].sql;
        assert.match(sql, /ON CONFLICT \(code\) DO UPDATE/);
        for (const ops of ['station_lat', 'receiver_id_no', 'carrier_name', 'route', 'radius_m']) assert.doesNotMatch(sql, new RegExp(ops));
    });
});

describe('Kho trung chuyển — người thuộc kho (regression: sys_log.objectid)', () => {
    it('should NOT pass the hub UUID as sys_log.objectid (INTEGER) when saving members', async () => {
        const KvHub = require('../models/kv.hub');
        const logs = [];
        const client = {query: async sql => (/SELECT id FROM kv_hub/.test(sql) ? {rowCount: 1, rows: [{id: 'h1'}]} : {rowCount: 0, rows: []}),
            release(){}};
        const pool = {connect: async () => client, query: async () => ({rows: []})};
        // Gọi method với this giả: khởi tạo model thật cần cả app Lilog.
        const hub = {pool, user: {username: 'vh.xeca'}, db: {log: async (...a) => { logs.push(a); }}, members: async () => []};
        await KvHub.prototype.set_members.call(hub, '3f2b8a3e-0000-4000-8000-000000000001', [5]);
        assert.equal(logs[0][2], 'kv.hub.members');
        assert.equal(logs[0][4], undefined);
    });
});
