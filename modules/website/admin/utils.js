const fs = require('fs'), path = require('path'), yaml = require('js-yaml');

async function loadviews(base, dirs) {
    let files = [];
    for (let i = 0; i < dirs.length; i++) {
        let views = await loadOneDir(base, dirs[i]);
        files = files.concat(views);
    }
    return files;
}

async function loadOneDir(base, views, files) {
    files = files || [];
    let dir = path.join(base, views);
    let _files = fs.readdirSync(dir);
    for (let f = 0; f < _files.length; f++) {
        let filename = _files[f];
        if (path.extname(filename) != ".pug") continue;
        if (fs.statSync(path.join(dir, filename)).isDirectory()) {
            //go
            files = loadOneDir(path.join(dir, _files[f]), files);
        } else {
            try{
                let items = await parseFile(path.join(dir, filename));
                let v = {
                    name: path.join(views, filename.substr(0, filename.length - 4)),
                    widgets: items.widgets,
                    layout: items.layout || '',
                    is_layout: items.isLayout || false
                }
                files.push(v);
            }catch(e){
                //just ignore the file
            }
        }
    }
    return files;
}

function parseFile(file) {
    const opts = {
        encoding: 'utf8',
        lineEnding: '//--'
    };
    return new Promise((resolve, reject) => {
        const rs = fs.createReadStream(file, { encoding: opts.encoding });
        let acc = '';
        let pos = 0;
        let index;
        rs.on('data', chunk => {
            index = chunk.indexOf(opts.lineEnding);
            acc += chunk;
            if (index === -1) {
                pos += chunk.length;
            } else {
                pos += index;
                rs.close();
            }
        })
        .on('close', () => {
            try{
                let data = acc.slice(acc.charCodeAt(0) === 0xFEFF ? 1 : 0, pos);
                let lines = data.split('\n');
                let y = [];
                let spaces = lines[1].indexOf(lines[1].trim()) 
                for(let i=1; i<lines.length-1; i++){
                    y.push(lines[i].substr(spaces));
                }
                let doc = yaml.safeLoad(y.join('\n'));
                resolve(doc);
            }catch(e){
                reject(e);
            }
            
        })
        .on('error', err => resolve({ contents: [] }));
    });
}
module.exports = {
    loadView: loadviews
};