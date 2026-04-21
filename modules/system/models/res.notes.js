const { Model, DATATYPES } = require('template-core').models;
const marked = require('marked');
const fs = require('fs-extra'), path = require('path');
const sanitizeHtml = require('sanitize-html');
const auth = require('../auth');

class ResNotes extends Model {
    constructor(db) {
        super("res_notes", {
            id: { pk: true, datatype: "serial" },
            oid: {datatype: DATATYPES.STRING, required: true, label: 'Object ID'},
            content: {datatype: DATATYPES.TEXT, label: 'Nội dung'},
            who: {datatype: DATATYPES.INTEGER, required: true, label: 'User', relationship: {model: 'res.party', ondelete: 'CASCADE'}},
        }, db)
    }

    permissions() {
        return {
            read: true,
            write: true,
            delete: false
        }
    }

    async init(){
        await super.init();
        await this.pool.query("CREATE INDEX idx_res_notes_oid ON res_notes (oid)");
    }

    async search(domains, opts){
        if (!this._user_can(auth.MANAGER)){
            domains = [
                '!',
                ['content', 'STARTS', '*system*']
            ].concat(domains);
        }
        let results = await super.search(domains, opts);
        for(let result of results){
            if (result.content){
                result.html = marked.parse(result.content);
            }else{
                result.html = '';
            }
        }
        return results;
    }
    beforeUpdate(model, args){
        throw new Error('Không được chỉnh sửa');
    }

    async notify_thread_follower(note, user){
        const id = note.oid;
        const Follower = this.db.getModel('sys.follow');
        let followers = await Follower.search([['oid', '=', 'notes:' + id], ['follow', '=', true], ['userid', '<>', user.id]]);
        const Noti = this.db.getModel('sys.notification');
        for(let follower of followers){
            let content = note.content.length > 60 ? note.content.substr(0, 60) : note.content;
            Noti.write({
                message: `${user.name}: ${content}`,
                receiver: follower.userid,
                is_read: false,
                target_url: note.ref_url,
                meta: { model: 'res.note', from_oid: id, url: note._url}
            }).catch(e => {
                this.log.error({err: e.message}, 'notification write failed');
            });
        }
    }
    async might_follow(note, user){
        if (!user || !user.id) return;
        const Follower = this.db.getModel('sys.follow');
        let follow = await Follower.first([['oid', '=', 'notes:' + note.oid], ['userid', '=', user.id]]);
        if (!follow){
            await Follower.write({
                userid: user.id,
                oid: 'notes:' + note.oid,
                follow: true
            })
        }
    }
    async write(args, opts){
        if (!args.content){
            throw new Error('Empty content');
        }
        args.who = this.user.party_id;
        args.content = sanitizeHtml(args.content);
        let rs = await this._write(args, opts, {no_db_log: true});
        if (args.attachments){
            for(let attach of args.attachments){
                let dest = path.join(this.db.app.app_dir, 'public/attachments', attach.filename.substr(0, 2), attach.filename.substr(2, 2));
                if (!fs.existsSync(dest)){
                    fs.mkdirSync(dest, {recursive: true});
                }
                fs.move(path.join('/tmp/multer', attach.filename), path.join(dest, attach.safename), e => {
                    if (e) this.log.error({err: e.message, file: attach.filename}, 'attachment move failed');
                });
            }
        }
        opts = opts || {};
        args._url = opts.url;
        this.might_follow(args, this.user);
        this.notify_thread_follower(args, this.user)
        //lets find mentions
        const reg = /\(\/profile\/(\d+)\?r=mention\)/gm
        let users = new Set();
        let match;
        while((match = reg.exec(args.content)) !== null){
            users.add(parseInt(match[1]));
        }
        if (users.size > 0){
            const User = this.db.getModel('user');
            const Noti = this.db.getModel('sys.notification');
            const message = `${this.user.name} nhắc đến bạn trong một trao đổi.`;
            const logger = this.db.app.logger;
            async function noti(id){
                try {
                    let user = await User.findById(id);
                    await Noti.write({
                        message,
                        receiver: user.id,
                        is_read: false,
                        target_url: args.ref_url,
                        meta: {
                            model: 'res.note',
                            from_oid: rs.id
                        }
                    })
                } catch (error) {
                    logger.warn({err: error.message, user_id: id, note_id: rs && rs.id}, 'notify-on-note failed');
                }
            }
            for(const userid of users.values()){
                noti(userid);
            }
        }
        return rs;
    }
}

module.exports = ResNotes;