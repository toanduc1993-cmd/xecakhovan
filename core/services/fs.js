const fs = require('fs'),
crypto = require('crypto'),
path = require('path');

class File{
    constructor(app){
        let config = app.config;
        this.tmp_dir = config.tmp_dir;
        this.public_dir = config.public_dir || path.join(app.app_dir, 'public');
    }

    mk_tmp(){
        if (this.tmp_dir && !fs.existsSync(this.tmp_dir)){
            fs.mkdirSync(this.tmp_dir);
            return this.tmp_dir;
        }else{
            return fs.mkdtempSync("/tmp/ll");
        }
    }

    mv_to_public(file, sub, opts={}){
        try{
            const file_content = fs.readFileSync(file);
            const hash = crypto.createHash('sha1').update(file_content).digest('hex');
            const _path = path.join(sub, hash.substring(0, 2), hash.substring(2,4));
            const dir = path.join(this.public_dir, _path);
            if (!fs.existsSync(dir)){
                fs.mkdirSync(dir, {recursive: true});
            }
            const ext = path.extname(file);
            console.log(dir, _path, hash);
            //dung copyFile de tranh loi cross-device link not permitted
            fs.copyFile(file, path.join(dir, hash + ext), (e) => {
                console.log(e);
            });
            return path.join("/", _path, hash + ext);
        }catch(e){
            //fail to move file.
            throw e;
        }
    }
}

module.exports = {
    File
}