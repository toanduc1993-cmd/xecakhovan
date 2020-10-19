(function (global, factory) {
	if (typeof define === "function" && define.amd) {
		define(['module', 'exports'], factory);
	} else if (typeof exports !== "undefined") {
		factory(module, exports);
	} else {
		var mod = {
			exports: {}
		};
		factory(mod, mod.exports);
		global.$fn = mod.exports;
	}
})(this, function (module, exports) {
    'use strict';
    numeral.locale('vi');
	var fn = function fn(options) {
      
    };
    fn.model = {
        execute(model, method, args){
            return jQuery.post(resources.EXECUTE, {
                model, method, args
            }, "application/json")
        },
        search(payload){
            return jQuery.post(resources.SEARCH, payload, "application/json");
        },
        write(model, data){
            return jQuery.post(resources.WRITE, {
                model,
                args: data
            }, "application/json");
        },
        read(model, id, options){
            return jQuery.post(resources.READ, {
                model,
                id,
                options
            }, "application/json");
        },
        export(model, args){
            args = args || {};
            args.model = model;
            return jQuery.post(resources.EXPORT, args, "application/json");
        },
        export_csv(model, args, filename){
            args = args || {};
            args.model = model;
            return jQuery.post(resources.EXPORT, args, "application/json").then(function(body, text, res){
                var blob = new Blob([body],{type: res.getResponseHeader('content-type')});
                var link = document.createElement('a');
                link.href = window.URL.createObjectURL(blob);
                link.download = filename;
                link.click();
                return true;
            }).catch(function(res){
                toastr.error(res.message || "failed");
                return false;
            });
        },
        delete(model, ids){
            return jQuery.post(resources.DELETE, {
                model,
                ids,
            }, "application/json");
        }
    }

    fn.format = {
        number(source, format){
            format = format || '0,0';
            return numeral(source).format(format);
        },
        date(input, format){
            format = format || 'DD/MM/YYYY';
            return moment(input).format(format);
        },
        tampstamp(input, format){
            format = format || 'DD/MM/YYYY';
            return moment.unix(input).format(format);
        },
        datetime(input, format){
            format = format || 'DD/MM/YYYY hh:mm:ss';
            return moment(input).format(format);
        }
    }

	exports.default = fn;
	module.exports = exports['default'];
});

