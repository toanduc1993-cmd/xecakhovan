const {ApiError} = require('./errors')

var ctrl = {};
ctrl.search = async function (req, res, next) {
    try {
        let data = req.body;
        //restrict access to model by user/roles
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        if (permission.read !== true){
            req.required(permission.read, permission.write);
        }
        data.options = data.options || {};
        if (!data.fetchall) {
            if (data.page && data.page > 0){
                data.options.offset = (data.page - 1) * data.perpage;
            }else{
                data.page = 1;
                data.options.offset = 0;
            }
            if (data.perpage){
                data.options.limit = data.perpage;
            }else{
                data.perpage = 20;
                data.options.limit = 20;
            }
        }
        let count = 0;
        let items = await model.search(data.domains, data.options);
        if (data.fetchall){
            count = items.length;
        }else if (data.options.limit > items.length){
            count = items.length + data.options.offset;
        }else{
            count = await model.count(data.domains, data.options);
        }

        res.json({
            data: items,
            meta: {
                page: data.page,
                pages: parseInt(Math.ceil(count/data.perpage)),
                perpage: data.perpage,
                total: parseInt(count)
            }
        });
    } catch (e) {
        next(e)
    }
}

ctrl.write = async function(req, res, next){
    try {
        let data = req.body;
        let model = req.db.getModel(req.body.model, {user: req.user});
        //TODO: do we need seperate create and update?
        let permission = model.permissions();
        if (permission.write !== true){
            req.required(permission.write);
        }
        let result = await model.write(data.args);
        res.json({ok: true, message: "Thành công!", result});
    } catch (error) {
        console.log(error);
        res.status(500).json({ok: false, message: error.message});
    }
}

ctrl.execute = async function(req, res, next){
    try {
        let data = req.body;
        let ctx = req.db.app.getContext();
        ctx.user = req.user;

        //black list cac model thuộc hệ thống.
        const allowed_models = [
            'res.address.entity'
        ]
        if (!allowed_models.includes(data.model)){
            if (!data.model ||
                data.model.startsWith('sys.') || 
                data.model.startsWith('res.') ||
                ['user', 'role', 'user.preference', 'session'].includes(data.model)
            ){
                throw new ApiError("Invalid method call");
            }
        }
        if (data.method == "init" || data.method == "sync" || data.method.indexOf("_") == 0){
            throw new ApiError("method not supported");
        }
        if (data.method == 'search' || data.method == 'read'){
            data.args[1] = Object.assign({limit: 20}, data.args[1]);
            if (data.args[1].limit > 100 || data.args[1].limit <= 0){
                throw new ApiError("Invalid param");
            }
            delete data.args[1].joins;
        }
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        permission.search = permission.read;
        if (permission[data.method] === undefined){
            permission = model._base_permissions();
        }
        if (permission[data.method] !== true){
            if (typeof permission[data.method] == 'object'){
                req.required(permission[data.method]);    
            }else{
                req.required({id: permission[data.method] || `${data.model}_${data.method}`});
            }
        }
        if (data.options){
            let keys = Object.keys(data.options);
            for(let key of keys){
                if (key.indexOf("_") == 0){
                    delete data.options[key];
                }
            }
        }else{
            data.options = {};
        }
        if (typeof model[data.method] != "function"){
            throw new ApiError(`Phương thức ${data.model}.${data.method} không tồn tại`);
        }
        let result = null;
        if (data.args && Array.isArray(data.args)){
            result = await model[data.method](...data.args);
        }else if (data.domains){
            result = await model[data.method](data.domains, data.options);
        }else {
            throw new ApiError("Invalid api call");
        }
        res.json({ok: true, message: "Thành công!", result});
    } catch (error) {
        if (error instanceof ApiError){
            req.core.logger.error({detail: error.message, data: req.body}, "execute error");
            res.json({ok: false, message: error.message});
        }else{
            req.core.logger.error({detail: error.message, stack: error.stack, data: req.body}, "execute error");
            res.json({ok: false, message: 'Unknown error'});
        }
        
    }
}

ctrl.execute2 = async function(req, res, next){
    try {
        let ctx = req.db.app.getContext();
        ctx.user = req.user;
        let args = req.body;
        const {
            method
        } = req.params;

        const model = req.params.model.replace(/-/g, '.');
        //black list cac model thuộc hệ thống.
        const allowed_models = [
            'res.address.entity'
        ]
        if (!allowed_models.includes(model)){
            if (model.startsWith('sys.') || 
                model.startsWith('res.') ||
                ['user', 'role', 'user.preference', 'session'].includes(model)
            ){
                throw new ApiError("Invalid method call");
            }
        }
        if (method == "init" || method == "sync" || method.indexOf("_") == 0){
            throw new ApiError("method not supported");
        }
        if (method == 'search' || method == 'read'){
            args[1] = Object.assign({limit: 20}, args[1]);
            if (args[1].limit > 100 || args[1].limit <= 0){
                throw new ApiError("Invalid param");
            }
            delete args[1].joins;
        }
        const Model = req.db.getModel(model, {user: req.user});
        let permission = Model.permissions();
        permission.search = permission.read;
        if (permission[method] === undefined){
            permission = Model._base_permissions();
        }
        if (permission[method] !== true){
            if (typeof permission[method] == 'object'){
                req.required(permission[method]);    
            }else{
                req.required({id: permission[method] || `${model}_${method}`});
            }
        }
        
        if (typeof Model[method] != "function"){
            throw new ApiError(`Phương thức ${model}.${method} không tồn tại`);
        }
        let result = null;
        if (args && Array.isArray(args)){
            result = await Model[method](...args);
        }else{
            result = await Model[method](args);
        }
        res.json({ok: true, message: "Thành công!", result});
    } catch (error) {
        if (error instanceof ApiError){
            res.json({ok: false, message: error.message});
        }else{
            //?
            res.json({ok: false, message: error.message});
        }
    }
}

ctrl.delete = async function(req, res, next){
    try {
        let data = req.body;
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        if (permission.delete === undefined){
            if (permission.write !== true){
                req.required(permission.write);
            }
        }else{
            if (permission.delete !== true){
                req.required(permission.delete);
            }
        }
        let result = await model.remove([['id', 'IN', data.ids]], {});
        if (result.rowCount > 0){
            req.db.log(req.user.username, `Xóa ${data.model}`, `${data.model}.delete`, {ids: data.ids});
            res.json({ok: true, message: `${result.rowCount} record deleted.`})
        }else{
            res.status(500).json({ok: false, message: `Record cannot be deleted.`});
        }
    } catch (error) {
        console.log(error);
        res.status(500).json({ok: false, message: error.message});
    }
}

ctrl.read = async function(req, res, next){
    try {
        let options = req.body.options || {};
        let model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        if (permission.read !== true){
            req.required(permission.read, permission.write);
        }
        let record = await model.read([['id', '=', req.body.id]], options);
        res.json({
            data: record[0]
        });
    } catch (error) {
        console.log(error);
        res.status(500).json({})
    }
}

module.exports = ctrl;
