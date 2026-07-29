const {ApiError} = require('./errors');
const { ok, fail } = require('template-core/lib/response');

const ctrl = {};

ctrl.execute = async function(req, res, next){
    try {
        const data = req.body;
        const ctx = req.db.app.getContext();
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
        if (data.method === "init" || data.method === "sync" || data.method.indexOf("_") === 0){
            throw new ApiError("method not supported");
        }
        if (data.method === 'search' || data.method === 'read'){
            data.args[1] = Object.assign({limit: 20}, data.args[1]);
            if (data.args[1].limit > 100 || data.args[1].limit <= 0){
                throw new ApiError("Invalid param");
            }
            delete data.args[1].joins;
        }
        const model = req.db.getModel(req.body.model, {user: req.user});
        let permission = model.permissions();
        permission.search = permission.read;
        if (permission[data.method] === undefined){
            permission = model._base_permissions();
        }
        if (permission[data.method] !== true){
            if (typeof permission[data.method] === 'object'){
                req.required(permission[data.method]);    
            }else{
                req.required({id: permission[data.method] || `${data.model}_${data.method}`});
            }
        }
        if (data.options){
            const keys = Object.keys(data.options);
            for(const key of keys){
                if (key.indexOf("_") === 0){
                    delete data.options[key];
                }
            }
        }else{
            data.options = {};
        }
        if (typeof model[data.method] !== "function"){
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
        res.json(ok(result));
    } catch (error) {
        req.core.logger.error({detail: error.message, model: req.body && req.body.model, method: req.body && req.body.method, request_id: req.id}, 'execute error');
        const code = error instanceof ApiError ? 'API_ERROR' : 'EXECUTE_ERROR';
        // 64B-BE — forward err.details (nếu có) như execute2, cho App máy-đọc lỗi structured.
        res.json(fail(code, error.message || 'Unknown error', {request_id: req.id, details: error.details}));
    }
}

ctrl.execute2 = async function(req, res, next){
    try {
        const ctx = req.db.app.getContext();
        ctx.user = req.user;
        const args = req.body;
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
        if (method === "init" || method === "sync" || method.indexOf("_") === 0){
            throw new ApiError("method not supported");
        }
        if (method === 'search' || method === 'read'){
            //set default limit = 20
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
            if (typeof permission[method] === 'object'){
                req.required(permission[method]);    
            }else{
                req.required({id: permission[method] || `${model}_${method}`});
            }
        }
        
        if (typeof Model[method] !== "function"){
            throw new ApiError(`Phương thức ${model}.${method} không tồn tại`);
        }
        let result = null;
        if (args && Array.isArray(args)){
            result = await Model[method](...args);
        }else{
            result = await Model[method](args);
        }
        res.json(ok(result));
    } catch (error) {
        req.core.logger.error({detail: error.message, model: req.params && req.params.model, method: req.params && req.params.method, request_id: req.id}, 'execute2 error');
        const code = error instanceof ApiError ? 'API_ERROR' : 'EXECUTE_ERROR';
        // 64A.4 — model có thể đính err.details (object) để App nhận dữ liệu điều hướng
        // (vd open_visit_id khi chặn mở điểm mới). fail() chỉ nhét khi có — tương thích cũ.
        res.json(fail(code, error.message || 'Unknown error', {request_id: req.id, details: error.details}));
    }
}

module.exports = ctrl;
