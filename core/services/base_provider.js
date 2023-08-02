const core = require('../index'),
    fs = require('fs'),
    path = require('path');

class Provider {
    constructor(opts = {}) {
        this._logger = opts.logger;
    }
    static ERROR_NONE = 1;
    static ERROR_UNKOWN = 2
    static ERROR_FAILED = 3;
    static ERROR_FALLBACK = 4;
    static PENDING = 5;

    has_service(service) {
        if (this._services && Array.isArray(this._services) && this._services.includes(service)) {
            return true;
        }
        return false;
    }

    test() {
        throw new Error('Not implemented');
    }

    read_file(file) {
        let assets_path = core.app && core.app.config.assets_dir ? core.app.config.assets_dir : path.resolve(path.join(__dirname, '../../assets'));
        return fs.readFileSync(path.join(assets_path, file));
    }

    static get_config(){
        return {
            id: '',
            name: '',
            config_template: {}
        }
    }
}

module.exports = Provider;