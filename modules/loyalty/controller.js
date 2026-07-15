const path = require('path');
const fs = require('fs');
const p = require('./auth');

const ADJUSTMENT_MODEL = 'loyalty.point.adjustment';

function render(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            const view = opts.folder === '.' ? opts.file : `${opts.folder}/${opts.file}`;
            res.render(`loyalty:${view}`, Object.assign({}, req.params, {
                is_manager: req.allowTo(p.MANAGE),
            }));
        } catch (error) {
            next(error);
        }
    };
}

function startpage(req, res, next) {
    try {
        req.required(p.VIEW);
        res.render('loyalty:programs/list');
    } catch (error) {
        next(error);
    }
}

function generic(req, res, next) {
    try {
        const folder = req.params.folder;
        const fname = req.params.file;
        if (!/^[a-zA-Z0-9_-]+$/.test(folder) || !/^[a-zA-Z0-9_-]+$/.test(fname)) {
            const e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        req.required('loyalty_manage', `loyalty_${folder}`);
        const file = path.join(__dirname, 'views', folder, fname + '.pug');
        if (!fs.existsSync(file)) {
            const e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        res.render(`loyalty:${folder}/${fname}`, {
            can_adjust: req.allowTo(p.ADJUST),
            is_manager: req.allowTo(p.MANAGE),
        });
    } catch (error) {
        next(error);
    }
}

function importView(req, res, next) {
    try {
        req.required(p.ADJUST);
        if (!fs.existsSync('/tmp/multer')) {
            fs.mkdir('/tmp/multer', () => {});
        }
        const Model = req.db.getModel(ADJUSTMENT_MODEL);
        res.render('system:import', {
            model: ADJUSTMENT_MODEL,
            columns: Model.importable_fields(),
        });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    startpage,
    generic,
    importView,
    render,
};
