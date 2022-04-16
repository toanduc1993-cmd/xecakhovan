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
    function _post(url, data){
        return jQuery.ajax(url, {
            data: JSON.stringify(data),
            method: 'POST',
            contentType: 'application/json'
        });
    }
    fn.model = {
        execute(model, method, args){
            return _post(resources.EXECUTE, {model, method, args})
        },
        search(payload){
            return _post(resources.SEARCH, payload);
        },
        write(model, data){
            return _post(resources.WRITE, {model, args: data});
        },
        read(model, id, options){
            return _post(resources.READ, {model, id, options});
        },
        export(model, args){
            args = args || {};
            args.model = model;
            return _post(resources.EXPORT, args);
        },
        export_csv(model, args, filename){
            args = args || {};
            args.model = model;
            return jQuery.post(resources.EXPORT, args, "json").then(function(body, text, res){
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
            return _post(resources.DELETE, {
                model,
                ids,
            });
        }
    }

    fn.format = {
        number(source, format){
            if (typeof source === 'string'){
                source = parseFloat(source);
            }
            format = format || '0,0.[00]';
            return numeral(source).format(format);
        },
        money(source, format){
            if (typeof source === 'string'){
                source = parseFloat(source);
            }
            format = format || '0,0.00';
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

    fn.hash = function(str) {
        if (typeof str == 'object'){
            str = JSON.stringify(str);
        }
        var hash = 0, i, chr;
        for (i = 0; i < str.length; i++) {
            chr   = str.charCodeAt(i);
            hash  = ((hash << 5) - hash) + chr;
            hash |= 0; // Convert to 32bit integer
        }
        return hash;
    }

    fn.round = function(value, decimals) {
        if (decimals != 0 && !decimals){
            decimals = 2;
        }
        return Number(Math.round(value+'e'+decimals)+'e-'+decimals);
    }

    fn.to_base_quantity = function (unit, quantity){
        if (unit.factor == 1) {
            return quantity;
        }
        if (unit.factor > 1){
            return fn.round(quantity * unit.factor, 2);
        }else{
            return fn.round(quantity / unit.rate, 2);
        }
    }
    fn.to_unit_quantity = function(unit, base_quantity){
        let q;
        if (unit.rate > 1){
            q = base_quantity * unit.rate;
        }else{
            q = base_quantity / unit.factor;
        }
        //TODO: precision is differ for each unit.
        let r = 2;
        if (unit.precision || unit.precision == 0){
            r = unit.precision;
        }
        q = fn.round(q, r);
        //make sure when convert back to base quantity, it will be the same.
        let b = fn.to_base_quantity(unit, q)
        if (b != base_quantity){
            let delta = fn.round((b - base_quantity) / unit.factor, 3);
            q = fn.round(q - delta, 3);
        }
        return q;
    }
	exports.default = fn;
	module.exports = exports['default'];
});

VuePlugin = {
    install(v, options){
        v.prototype.$execute = function(model, method, args, opts){
            let _opts = Object.assign({}, opts);
            if (_opts.confirm){
                return Swal.fire(Object.assign({
                    title: 'Bạn có chắc chắn?',
                    showCancelButton: true,
                    confirmButtonText: 'Đồng ý',
                    cancelButtonText: 'Hủy bỏ',
                  }, _opts.confirm)).then((result) => {
                    if (result.value === true) {
                        return this.$http.post(resources.EXECUTE, {model, method, args});
                    }
                  })
            }else{
                return this.$http.post(resources.EXECUTE, {model, method, args});
            }
        }
    }
}
Vue.use(VuePlugin);