/**
 * callApi — gọi API model dùng CHUNG cho các view, CHUẨN HOÁ báo lỗi:
 * BE trả lỗi nghiệp vụ dạng HTTP 200 + {ok:false, message} (common.js execute) → trước đây
 * frontend chỉ kiểm mã HTTP nên lệnh THẤT BẠI vẫn hiện toast xanh (báo thành công GIẢ).
 * Helper reject với CHÍNH object res (cùng shape nhánh lỗi HTTP) khi ok === false
 * → error-callback sẵn có `(res.body && res.body.message)` chạy đúng, không sót chỗ nào.
 * Dùng: callApi(this.$http, url, payload).then(onOk, onFail)
 */
function callApi(http, url, payload) {
  return http.post(url, payload).then(function (res) {
    if (!res.body || res.body.ok === false) { return Promise.reject(res); }
    return res;
  });
}
window.callApi = callApi;

//vue common components
//Cache?
Vue.component('search-box', {
  template: '#tplSearchbox',
  props: {
    value: {default: [], type: Array},
    model: {},
    favourite: {default: true, type: Boolean},
    placeholder: {default: 'Tìm kiếm'},
    searchFields: {default: []},
    fields: {},
    daterange: {},
    tablename: {},
    customFields: {default: [], type: Array},
    getFields: {},
  },
  data: function () {
    var dates = {
      start: moment().add(-30, 'day').startOf('day').toDate(),
      end: moment().endOf('day').toDate()
    };
    if (this.daterange && typeof this.daterange === 'object'){
      if (this.daterange.default < 0){
        dates.start = moment().add(this.daterange.default, 'day').startOf('day').toDate();
      }else{
        dates.start = moment().startOf('day').toDate()
        dates.end = moment().add(this.daterange.default, 'day').endOf('day').toDate();
      }
    }
    return {
      keyword: '',
      dialog: {visible: false, field: null, operator: '=', value: ''},
      operators: {
        'number': ['=', '>', '<', '>=', '<=', '<>'],
        'string': ['=', '<>', 'LIKE', 'iLIKE'],
        'date': ['=', '>', '<', '>=', '<=', '<>'],
        'other': ['=', '<>'],
        select: ['=', '<>', 'IN'],
      },
      cols: [],
      domains: [],
      dates,
      busy: false,
      all_time: false,
      fav: {
        name: '',
        saving: false,
        items: []
      }
    }
  },
  mounted: function () {
    this.load_fields(() => {
      for(var i=0; i<this.value.length; i++){
        var domain = this.value[i];
        this.push({hidden: true, field: domain[0], operator: domain[1], value: domain[2]});
      }
      this.search();
      this.fav.items = this.fav_list();
    });
  },
  computed: {
    ops: function(){
      var f = this.cols.find(f => f.name == this.dialog.field);
      if (f){
        if (f.options && f.options.length > 0){
          return this.operators.select;
        }else if (f.relationship){
          return this.operators.other;
        }
        var datatype = f.datatype.toLowerCase();
        switch(datatype){
          case 'serial':
          case 'integer':
          case 'float':
          case 'bigserial':
          case 'bigint':
            return this.operators.number;
          case 'timestamptz': return this.operators.date;
          case 'text': return this.operators.string;
          default:
            if (datatype.indexOf("varchar") >= 0){
              return this.operators.string;
            }
            return this.operators.other;
        }
      }
      return this.operators.other;
    },
    ops_type: function(){
      var f = this.cols.find(f => f.name == this.dialog.field);
      if (f){
        if (f.relationship){
          if (this.fields && this.fields[f.name] && this.fields[f.name].select){
            return 'model-select';
          }
          return 'model-search';
        }
        if (f.options && f.options.length > 0){
          return 'select';
        }
        var datatype = f.datatype.toLowerCase();
        switch(datatype){
          case 'serial':
          case 'integer':
          case 'float':
            return 'number';
          case 'timestamptz': return 'date';
          case 'text': return 'other';
          case 'boolean': return 'boolean';
          default:
            return 'other';
        }
      }
      return 'other';
    },
    condition_text: function(){
      var domains = this.domains.filter(d => !d.hidden);
      if (domains.length == 0) return 'Điều kiện tìm kiếm'
      var text = domains.map(d => {
        return d.label + ' ' + d.operator + ' ' + (typeof d.value == 'string' ? '"' + d.value + '"' : d.value)
      }).join(' & ');
      return text;
    }
  },
  methods: {
    fav_save(){
      if (this.domains && this.domains.length){
        if (!this.fav.name) return;
        if (this.fav.items.find(i => i.name == this.fav.name)) return;
        this.fav.items.push({
          name: this.fav.name,
          all_time: this.all_time,
          domains: this.domains
        });
        let key = 'searchbox.fav.' + location.pathname;  
        localStorage.setItem(key, JSON.stringify(this.fav.items));
        this.fav.saving = false;
      }
    },
    fav_list(){
      let key = 'searchbox.fav.' + location.pathname;
      let items = localStorage.getItem(key);
      if (!items) return [];
      return JSON.parse(items);
    },
    fav_set(item){
      this.domains = item.domains.slice();
      this.all_time = item.all_time || false;
      this.search();
    },
    fav_rm(item, event){
      let items = this.fav_list();
      items = items.filter(i => i.name != item.name);
      this.fav.items = items;
      let key = 'searchbox.fav.' + location.pathname;
      localStorage.setItem(key, JSON.stringify(items));
      event.stopPropagation();
    },
    push: function(args){
      args = args || this.dialog;
      var f = this.cols.find(f => f.name == args.field) || {
        label: args.field
      };
      if (typeof args.value == 'string'){
        args.value = args.value.trim();
      }
      this.domains.push({
        label: f.label || f.name,
        field: args.field,
        value: args.value,
        operator: args.operator,
        ops: this.ops,
        ops_type: this.ops_type,
        relationship: f.relationship,
        options: f.options,
        hidden: !!args.hidden,
        display_field: f.display_field
      });
      this.dialog.field = '';
      this.dialog.operator = '=';
      this.dialog.value = '';
      this.dialog.display_field = 'name';
    },
    col_change: function(){
      var f = this.cols.find(f => f.name == this.dialog.field);
      if (f){
        this.dialog.relationship = f.relationship;
        this.dialog.col = f;
        this.dialog.display_field = f.display_field;
        this.dialog.value='';
      }
    },
    op_change(domain, ev){
      if (ev.target.value == 'IN'){
        domain.value = [domain.value];
      }else if (Array.isArray(domain.value)){
        domain.value = domain.value[0] || '';
      }
      domain.operator = ev.target.value;
    },
    del: function(i){
      this.domains.splice(i, 1);
    },
    search: function(){
      let domains = this.domains.map(d => {
        if (d.field == '|' || d.field == '&') return d.field;
        if (d.relationship && !d.value){
          d.value = 'NULL';
        }
        return [d.field, d.operator, d.value]
      });
      let custom = this.customFields.filter(d => d.value !== null && d.value !== '').map(d => {
        if (d.field == '|' || d.field == '&') return d.field;
        if (d.relationship && !d.value){
          d.value = 'NULL';
        }
        return [d.field, d.operator, d.value]
      });
      if (custom.length > 0){
        domains = domains.concat(custom);
      }
      if (this.daterange && this.all_time != true){
        let f = ''
        if (typeof this.daterange === 'string'){
          f = this.daterange;
        }else{
          f = this.daterange.col;
        }
        domains.unshift([f, '>=', this.dates.start]);
        domains.unshift([f, '<', this.dates.end]);
      }
      if (this.keyword){
        this.keyword = this.keyword.trim();
        for(var i=0; i<this.searchFields.length-1; i++){
          domains.push("|")
        }
        for(var i=0; i<this.searchFields.length; i++){
          let op = this.searchFields[i].indexOf('tsv') >= 0 ? 'tsplain' : 'ilike'
          domains.push([this.searchFields[i], op, this.keyword]);
        }
      }
      if (this.dialog.field && this.dialog.value){
        domains.push([this.dialog.field, this.dialog.operator, this.dialog.value]);
      }
      this.$emit('input', domains);
      this.$emit('change', domains);
      this.dialog.visible = false;
    },
    open_domain: function(){
      this.dialog.visible = true;
    },
    load_fields: async function(cb){
      var vm = this;
      try {
        if (this.getFields){
          this.cols = await this.getFields(); 
        }else{
          let res = await this.$http.post(resources.EXECUTE, {
            model: this.model, method: 'get_fields', args: []
          });
          vm.cols = res.body.result.map(c => {
            c.name = c.fullname;
            c.display_field = c.relationship == 'res.address' ? 'display_text' : 'name';
            return c;
          });
        }
        cb && cb();
      } catch (error) {
        console.log(error);
      }
    }
  }
})

var __select_cached = {};
Vue.component('model-select', {
  template: '<el-select v-model="val" filterable :multiple="multiple" :collapse-tags="collapseTags" :loading="busy" :placeholder="placeholder" clearable="true" :value-key="valueKey" :disabled="readonly" @change="onChange"><el-option v-for="item in sortedItems" :key="item[valueKey]" :label="item[label]" :value="item"></el-option></el-select>',
  computed: {
    // Đưa các giá trị đã chọn lên đầu dropdown (chỉ áp dụng khi multiple=true) để người dùng dễ
    // nhìn thấy lựa chọn hiện tại — không đổi thứ tự items gốc, chỉ sắp xếp view.
    sortedItems: function(){
      if (!this.multiple) return this.items;
      var val = Array.isArray(this.val) ? this.val : [];
      if (!val.length) return this.items;
      var key = this.valueKey;
      var selectedIds = {};
      val.forEach(function(v){ if (v && v[key] != null) selectedIds[v[key]] = true; });
      var picked = [], rest = [];
      this.items.forEach(function(it){
        if (it && selectedIds[it[key]]) picked.push(it); else rest.push(it);
      });
      return picked.concat(rest);
    }
  },
  props: {
    value: {},
    model: {},
    label: {},
    placeholder: {default: 'Chọn'},
    default: {},
    method: {default: 'search'},
    readonly: {default: false},
    valueKey: {default: 'id'},
    domains: {default: []},
    options: {default: {}},
    multiple: {type: Boolean, default: false},
    collapseTags: {type: Boolean, default: false},
  },
  data: function () {
      var val = {};
      if (this.multiple){
        val = this.value;
      }else if (this.value) {
          val.id = parseInt(this.value);
      }
      return {
        busy: false,
        val,
        req: null,
        items: []
      }
  },
  mounted: function () {
    this.remoteSearch();
  },
  watch: {
      value: function(val){
        if (this.multiple){
          this.val = val;
        }else{
          this.val = this.items.find(i => i[this.valueKey] == val);
          if (!this.val){
            var v = {};
            v[this.valueKey] = val;
            this.val = v;  
          }
        }
      },
      domains: function(val){
        //bo check vi neu check thi cho chon dia chi k chay
        this.domains = val;
        if (this.busy) this.busy = false;
        //why reset?
        //this.val = {id: 0};
        this.remoteSearch();
      }
  },
  methods: {
      onChange: function () {
        if (this.multiple){
          this.$emit('input', this.val);
        }else{
          this.$emit('input', this.val[this.valueKey]);
        }
        
        this.$emit('change', this.val, this.model);
      },
      remoteSearch: function(query){
          //todo: share and cache item list.
          var vm = this;
          if (this.busy) return;
          let method = this.method || 'search';
          let modelName = (vm.model && typeof vm.model === 'object') ? vm.model.model : vm.model;
          let payload = {
              model: modelName,
              method,
              args: [this.domains, this.options],
          }
          var key = $fn.hash(payload);
          if (__select_cached[key] && __select_cached[key].time + 60 > moment().unix()){
            this.items = __select_cached[key].value;
            return;
          }
          this.busy = true;
          this.$http.post(resources.EXECUTE, payload, {before: function(req){
            if (vm.req){
              vm.req.abort();
            }
            vm.req = req;
          }}).then(function (res) {
              vm.busy = false;
              if (res.body.ok){
                vm.items = res.body.result;
              }else{
                vm.items = [];
              }
              if (vm.default === 'first'){
                if (!vm.value && vm.items.length){
                  vm.val = vm.items[0];
                  vm.onChange();
                }
              }else if (vm.default === 'only'){
                if (!vm.value && vm.items.length == 1){
                  vm.val = vm.items[0];
                  vm.onChange();
                }
              }
              else if (vm.default){
                vm.items.unshift(vm.default);
              }
              __select_cached[key] = {
                value: vm.items,
                time: moment().unix()
              }
          }, function (res) {
              vm.busy = false;
          })
      }
  }
})
Vue.component('model-search', {
  template: '<el-select v-model="val" ref="el" :multiple="multiple" :disabled="disabled" clearable="true" @blur="onblur" filterable remote :remote-method="remoteSearch" :loading="busy" :placeholder="placeholder" :value-key="valueKey" @change="onChange"><el-option v-for="item in items" :key="item[valueKey]" :label="item[label]" :value="item"></el-option></el-select>',
  props: {
    value: {},
    model: {},
    label: {},
    placeholder: {default: 'Tìm kiếm'},
    default: {},
    method: {default: 'search'},
    disabled: {default: false},
    valueKey: {default: 'id'},
    domains: {default: []},
    args: {type: Array, default: []},
    multiple: {type: Boolean, default: false},
    mapResult: {},
  },
  data: function () {
    var vk = this.valueKey;
    if (this.multiple){
      //Multi: v-model là mảng ids ngoài, nội bộ giữ mảng {[vk]: id} để khớp value-key của el-select.
      var arr = (this.value || []).map(function(v){ var o = {}; o[vk] = v; return o; });
      return {busy: false, req: null, val: arr, items: []};
    }
    var val = {};
    if (this.value) val[vk] = this.value;
    return {busy: false, req: null, val: val, items: []};
  },
  mounted: function () {
    if (this.multiple){
      if (this.value && this.value.length){
        this.remoteSearch("", [[this.valueKey, "in", this.value]]);
      }
    } else if (this.value){
      this.remoteSearch("", [[this.valueKey, "=", this.value]]);
    }
  },
  watch: {
    value: function(val){
      var vk = this.valueKey;
      if (this.multiple){
        var cur = (this.val || []).map(function(x){ return x[vk]; });
        var same = Array.isArray(val) && cur.length === val.length
          && cur.every(function(v, i){ return v === val[i]; });
        if (same) return;
        if (val && val.length){
          this.remoteSearch("", [[vk, "in", val]]);
        }
        this.val = (val || []).map(function(v){ var o = {}; o[vk] = v; return o; });
        return;
      }
      if (this.val[vk] == val) return;
      this.remoteSearch("", [[vk, "=", val]]);
      this.val = {};
      this.val[vk] = val;
    },
    domains: function(val){
      if (this.domains == val) return;
      this.domains = val;
      this.model = {};
      this.model[this.valueKey] = 0;
      this.remoteSearch();
    },
    args: function(val){
      if (this.args == val) return;
      this.model = {};
      this.model[this.valueKey] = 0;
      this.remoteSearch();
    },
  },
  methods: {
    onblur(ev){
      this.$emit('blur', ev);
    },
    onChange: function () {
      var vk = this.valueKey;
      if (this.multiple){
        this.$emit('input', (this.val || []).map(function(x){ return x[vk]; }));
        this.$emit('change', this.val, this.model);
        return;
      }
      this.$emit('input', this.val[vk]);
      this.$emit('change', this.val, this.model);
    },
    focus(){
      this.$refs.el.focus();
    },
    remoteSearch: function(query, domains){
      var vm = this;
      if (!domains){
        domains = this.domains;
      }
      let method = this.method;
      let modelName = (vm.model && typeof vm.model === 'object') ? vm.model.model : vm.model;
      let payload = {
        model: modelName,
        method,
        args: [domains || [], {limit: 25, q: query, dropdown: true}],
      }
      if (this.args.length){
        payload.args = JSON.parse(JSON.stringify(this.args));
        if (!payload.args[1]) {payload.args[1] = {limit: 25}}
        payload.args[1].q = query;
        if (domains && domains.length > 0){
          payload.args[0] = domains;
        }
        for(let d of payload.args[0]){
          if (d[2] == '$query'){
            d[2] = query;
          }
        }
      }
      this.$http.post(resources.EXECUTE, payload, {
        before: function(req){
          if (vm.req){
            vm.req.abort();
          }
          vm.req = req;
      }}).then(function (res) {
        if (res.body.ok){
          if (vm.mapResult){
            vm.items = res.body.result.map(vm.mapResult)
          }else{
            vm.items = res.body.result;
          }
        }else{
          vm.items = [];
        }
        if (vm.default){
          vm.items.unshift(vm.default);
        }
      }, function (res) {
      })
    }
  }
})

Vue.component('model-view', {
  template: '<input type="text" :value="displaytext" readonly />',
  props: ['value', 'modelid', 'model', 'label'],
  data: function () {
      var model = {};
      if (this.value) {
          model.id = parseInt(this.value);
      }
      return {
          busy: false,
          displaytext: "",
          disabled: this.disabled,
          model_id: this.model || this.modelid,
      }
  },
  mounted: function () {
    if (this.value || this.value == 0){
      this.remoteSearch("", [["id", "=", this.value]]);
    }
  },
  watch: {
      value: function(val){
          this.remoteSearch("", [["id", "=", parseInt(val)]]);
      },
  },
  methods: {
    remoteSearch: function(query, domains){
        var vm = this;
        let payload = {
            model: vm.model_id,
            domains,
        }
        $fn.model.search(payload).then(function (res) {
            vm.busy = false;
            if (res.data && res.data.length){
              vm.displaytext = res.data[0][vm.label];
            }else{
              vm.displaytext = "";
            }
        })
    }
  }
})

function findChanges(original, data, fn) {
    var _data = [];
    for (var i = 0; i < original.length; i++) {
        var o = original[i];
        var d = data.find(function (item) { return fn(o, item) <= 2 })
        delete o._update;
        delete o._remove;
        if (d){
          delete d._update;
        }

        if (!d) {
            o._remove = true;
            _data.push(o)
        } else if (fn(o, d) == 1) {
          d._update = true;
          _data.push(d)
        }
    }
    for (var i = 0; i < data.length; i++) {
        var d = data[i];
        var o = original.find(function (item) { return fn(d, item) <= 2 })
        if (!o) {
            _data.push(d);
        }
    }
    return _data;
}

Vue.component("address-input", {
    template: "#tplAddressInput",
    props: ['value', 'readonly'],
    data: function(){
      return {
        modalVisible: false,
        readonly: this.readonly,
        modelId: 'res.address',
        domains: [],
        options: {q: ""},
        page: 1,
        perpage: 10,
        busy: false,
        items: [],
        total: 0,
        provinceDomains: [['country', '=', 'vnm'], ['parent', '=', 'NULL']],
        districtDomains: [['country', '=', 'vnm'], ['parent', '=', 0]],
        wardDomains: [['country', '=', 'vnm'], ['parent', '=', 0]],
        selected: this.value,
        modal: {
          form: {},
          visible: false
        }
      }
    },
    watch: {
      value: function(val){
          this.selected = val;
      }
    },
    methods: {
      validate: function(){ return true; },
      onProvinceChanged: function(province){
        //this.districtDomains = [['parent', '=', province.id]];
        this.wardDomains = [['country', '=', province.country], ['parent', '=', province.id]];
        this.modal.form.province = province.name;
        this.modal.form.country = province.country;
      },
      onDistrictChanged: function(district){
        this.wardDomains = [['parent', '=', district.id]];
        this.modal.form.district = district.name;
      },
      ok: function(){
        this.modalVisible = false;
        var selected = this.items.find(function(t){return t.selected});
        if (selected){
            this.selected = selected.id;
            this.$emit("input", selected.id);
        }
      },
      showTable: function(){
        if (this.readonly) return;
        this._read();
        this.modalVisible = true;
      },
      onSelectedChange: function(e){
        if (e.id){
            this.$emit("input", e.id);
        }
      },
      onWardChanged: function(e){
        this.modal.form.ward = e.name;
      },
      create: function(){
        this.modal.title = "Tạo mới";
        this.modal.is_new = true;
        this.modal.form.district_id = 1;
        this.modal.visible = true;
      },
      select: function(item){
        this.items.map(function(i){i.selected = false; return i;})
        item.selected = item.id;
      },
      search: function(){
        this._read();
      },
      _save: function(){
        if (!this.validate()) {
          toastr.warning("Dữ liệu không hợp lệ");
          return;
        }
        if (this.busy) return;
        this.busy = true;
        var vm = this;
        $fn.model.write(vm.modelId, vm.modal.form).then((res) => {
          vm.busy = false;
          vm.modal.visible = false;
          toastr.success(res.message);
          vm._read();
        }).catch(res => {
          vm.busy = false;
          toastr.error(res.message || "failed");
        })
      },
      _sort: function(e){
        if (e.direction != 'none'){
          this.options.orderBy = e.field + " " + e.direction
        }else{
          delete this.options.orderBy;
        }
        this._read();
      },
       _read: function(domains){
        if (this.busy) return;
        this.busy = true;
        //blockTable();
        var vm = this;
        $fn.model.search({
          model: vm.modelId, 
          domains: domains || vm.domains, 
          options: vm.options,
          page: vm.page,
          perpage: vm.perpage
        }).then(function(res){
          vm.allChecked = false;
          vm.busy = false;
          vm.items = res.data.map(i => {
            i.selected = false;
            return i;
          })
          vm.total = res.meta.total;
          vm.options.page = res.meta.page;
          //unblock();
        }).catch(function(res){
          vm.busy = false;
          //unblock();
        })
      }
      //end of methods
    }
  })

Vue.component("product-input", {
  template: "#tplProductInput",
  props: ['value', 'visible'],
  data: function(){
    return {
      visible: this.visible,
      busy: false,
      form: {},
      unit: null,
    }
  },
  methods: {
    unit_change: function(unit){
      this.form.unit = unit.display_name;
      this.unit = unit;
    },
    product_change: function(p){
      var that = this;
      that.form.product_name = p.display_name;
      that.form.price = p.list_price;
      that.form.unit_id = p.default_uom;
      that.form.quantity = 0;
      that.form.code = p.code;
      that.unit = null;
      if (p.default_uom){
        //need to get information for unit
        $fn.model.read('res.unit', p.default_uom, {}).then(function(res){
          that.unit = res.data;
          that.form.unit = that.unit.display_name;
        }).catch(function(res){
        })
      }
    },
    _add: function(close){
      //calculate base quantity
      if (!this.unit || this.form.quantity <= 0) return;
      if (this.unit.factor > 1){
        this.form.quantity_base = this.form.quantity * this.unit.factor;
      }else{
        this.form.quantity_base = this.form.quantity / this.unit.rate;
      }
      this.$emit("add", Object.assign({},this.form));
      if (close){
        this.close();
      }
    },
    close: function(val){
      val = val || false;
      this.visible = val;
      this.$emit("update:visible", val);
    }
    //end of methods
  }
})

Vue.component("party-input", {
  template: "#tplPartyInput",
  props: ['value', 'placeholder', 'readonly'],
  data: function(){
    return {
      modalVisible: false,
      modelId: 'res.party',
      placeholder: this.placeholder || 'Tìm kiếm',
      domains: [],
      options: {q: ""},
      page: 1,
      perpage: 10,
      busy: false,
      items: [],
      total: 0,
      selected: this.value,
      readonly: this.readonly,
      modal: {
        form: {},
        visible: false
      }
    }
  },
  watch: {
    value: function(val){
        this.selected = val;
    }
  },
  methods: {
    validate: function(){ return true; },
    ok: function(){
      this.modalVisible = false;
      var selected = this.items.find(function(t){return t.selected});
      if (selected){
          this.selected = selected.id;
          this.$emit("input", selected.id);
          this.$emit("change", selected);
      }
    },
    showTable: function(){
      if (this.readonly) return;
      this._read();
      this.modalVisible = true;
    },
    onSelectedChange: function(e){
      if (e.id){
          this.$emit("input", e.id);
          this.$emit("change", e);
      }
    },
    create: function(){
      this.modal.title = "Tạo mới";
      this.modal.is_new = true;
      //this.modal.form = Object.assign({}, templateModel);
      this.modal.visible = true;
    },
    select: function(item){
      this.items.map(function(i){i.selected = false; return i;})
      item.selected = item.id;
    },
    search: function(){
      this._read();
    },
    _save: function(){
      if (!this.validate()) {
        toastr.warning("Dữ liệu không hợp lệ");
        return;
      }
      if (this.busy) return;
      this.busy = true;
      var vm = this;
      $fn.model.write(vm.modelId, vm.modal.form).then(function(res){
        vm.busy = false;
        vm.modal.visible = false;
        vm.modal.form = {name: "", mobile: ""}
        toastr.success(res.message);
        vm._read();
      }).catch(function(res){
        vm.busy = false;
        toastr.error(res.message || "failed");
      })
    },
    _sort: function(e){
      if (e.direction != 'none'){
        this.options.orderBy = e.field + " " + e.direction
      }else{
        delete this.options.orderBy;
      }
      this._read();
    },
     _read: function(domains){
      if (this.busy) return;
      this.busy = true;
      var vm = this;
      $fn.model.search({
        model: vm.modelId, 
        domains: domains || vm.domains, 
        options: vm.options,
        page: vm.page,
        perpage: vm.perpage
      }).then(function(res){
        vm.allChecked = false;
        vm.busy = false;
        vm.items = res.data.map(i => {
          i.selected = false;
          return i;
        })
        vm.total = res.meta.total;
        vm.options.page = res.meta.page;
      }).catch(function(res){
        vm.busy = false;
      })
    }
    //end of methods
  }
})

Vue.component("daterange-subheader", {
  template: '<a href="javascript:;" ref="picker" class="btn kt-subheader__btn-daterange" :data-placement="placement"><span class="kt-subheader__btn-daterange-title">{{title}}</span>&nbsp;<span class="kt-subheader__btn-daterange-date">{{range}}</span><i class="flaticon2-calendar-1"></i></a>',
  props: ["value", "placement"],
  data: function(){
    return {
      range: "",
      title: "",
      placement: this.placement || "left"
    }
  },
  watch: {
    value: function(val){
        if (val.start && val.end){
          var range = moment(val.start).format('DD/MM/YYYY') + ' - ' + moment(val.end).format('DD/MM/YYYY');
          if (range != this.range){
            this.range = range;
            var picker = this.picker.data('daterangepicker');
            picker.setStartDate(moment(val.start));
            picker.setEndDate(moment(val.end));
          }
        }else{
          var start = moment();
          this.range = start.format('DD/MM/YYYY') + ' - ' + start.format('DD/MM/YYYY');
          var picker = this.picker.data('daterangepicker');
          picker.setStartDate(start);
          picker.setEndDate(start);
          this.$emit('input', { start: start.startOf('day').toDate(), end: start.endOf('day').toDate() });
        }
    }
  },
  mounted: function(){
    this.picker = $(this.$refs.picker);
    var val = this.value || {};
    var start = moment(val.start) || moment();
    var end = moment(val.end) || moment();
    var that = this;
    function cb(start, end, label) {
      if (label == 'Hôm nay') {
        that.title = 'Hôm nay:';
        that.range = start.format('DD/MM');
      } else if (label == 'Hôm qua') {
        that.title = 'Hôm qua:';
        that.range = start.format('DD/MM');
      } else {
        that.title = "";
        that.range = start.format('DD/MM/YYYY') + ' - ' + end.format('DD/MM/YYYY');
      }
      that.$emit('input', { start: start.startOf('day').toDate(), end: end.endOf('day').toDate() });
    }
    
    this.picker.daterangepicker({
      direction: KTUtil.isRTL(),
      startDate: start,
      endDate: end,
      showDropdowns: true,
      maxDate: moment(),
      dateLimit: { days: 365 * 3 },
      opens: this.placement,
      ranges: {
        'Hôm nay': [moment(), moment()],
        'Hôm qua': [moment().subtract(1, 'days'), moment().subtract(1, 'days')],
        '7 Ngày': [moment().subtract(6, 'days'), moment()],
        '30 Ngày': [moment().subtract(29, 'days'), moment()],
        'Tháng này': [moment().startOf('month'), moment().endOf('month')],
        'Tháng trước': [moment().subtract(1, 'month').startOf('month'), moment().subtract(1, 'month').endOf('month')],
        '6 Tháng': [moment().subtract(6, 'month'), moment()],
        '1 Năm': [moment().subtract(12, 'month'), moment()],
      },
      locale: {
        applyLabel: 'Chọn',
        cancelLabel: 'Chọn lại',
        fromLabel: 'Từ',
        toLabel: 'Tới',
        customRangeLabel: 'Tùy chọn',
        daysOfWeek: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
        monthNames: ['Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'],
        firstDay: 1
      }
    }, cb);
    
    cb(start, end, '');
  },
  methods: {
    //end methods
  }
})

Vue.component("daterange-future", {
  template: '<a href="#" ref="picker" class="btn kt-subheader__btn-daterange" :data-placement="placement"><span class="kt-subheader__btn-daterange-title">{{title}}</span>&nbsp;<span class="kt-subheader__btn-daterange-date">{{range}}</span><i class="flaticon2-calendar-1"></i></a>',
  props: ["value", "placement"],
  data: function(){
    return {
      range: "",
      title: "",
      placement: this.placement || "left"
    }
  },
  mounted: function(){
    var picker = $(this.$refs.picker);
    var val = this.value || {};
    var start = moment(val.start) || moment();
    var end = moment(val.end) || moment();
    var that = this;
    function cb(start, end, label) {
      if (label == 'Hôm nay') {
        that.title = 'Hôm nay:';
        that.range = start.format('DD/MM');
      } else if (label == 'Hôm qua') {
        that.title = 'Hôm qua:';
        that.range = start.format('DD/MM');
      } else {
        that.title = "";
        that.range = start.format('DD/MM') + ' - ' + end.format('DD/MM');
      }
      that.$emit('input', { start: start.startOf('day').toDate(), end: end.endOf('day').toDate() });
      that.$emit('change', { start: start.startOf('day').toDate(), end: end.endOf('day').toDate() });
    }
    
    picker.daterangepicker({
      direction: KTUtil.isRTL(),
      startDate: start,
      endDate: end,
      dateLimit: { days: 365 * 3 },
      opens: this.placement,
      ranges: {
        '7 Ngày': [moment(), moment().add(6, 'days')],
        '30 Ngày': [moment(), moment().add(29, 'days')],
        'Tháng này': [moment().startOf('month'), moment().endOf('month')],
      },
      locale: {
        applyLabel: 'Chọn',
        cancelLabel: 'Chọn lại',
        fromLabel: 'Từ',
        toLabel: 'Tới',
        customRangeLabel: 'Tùy chọn',
        daysOfWeek: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
        monthNames: ['Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'],
        firstDay: 1
      }
    }, cb);
    
    cb(start, end, '');
  },
  methods: {
    //end methods
  }
})

Vue.component("datetime-picker", {
  template: '<div class="input-group date"><input ref="picker" :value="initial" type="text" class="form-control" readonly/><div class="input-group-append"><span class="input-group-text"><i class="la la-calendar glyphicon-th"></i></span></div></div>',
  props: ["value", "options"],
  data: function(){
    var initial = "";
    if (this.value){
      initial = moment(this.value).format("DD/MM/YYYY HH:mm");
    }
    var _options = Object.assign({
      todayHighlight: true,
      autoclose: true,
      pickerPosition: 'bottom-left',
      todayBtn: true,
      initialDate: this.value,
      endDate: new Date(),
      format: 'dd/mm/yyyy hh:ii'
    }, this.options);
    return {
      value: this.value,
      initial,
      opts: _options,
    }
  },
  watch: {
    value: function(val){
      if (true){
        this.initial = moment(val).format("DD/MM/YYYY HH:mm");
        $(this.$refs.picker).datetimepicker('update');
      }
    }
  },
  mounted: function(){
    var picker = $(this.$refs.picker);
    var that = this;
    picker.datetimepicker(this.opts).on('changeDate', ev => {
      that.$emit('input', ev.date);
      that.$emit('change', ev.date);
    })
  }
})

Vue.component("date-picker", {
  template: '<div class="input-group date"><input ref="picker" :disabled="disabled" v-model="initial" @change="input_changed" type="text" class="form-control"/><div class="input-group-append"><span class="input-group-text"><i class="la la-calendar glyphicon-th"></i></span></div></div>',
  props: ["value", "options", "disabled"],
  data: function(){
    var initial = "";
    if (this.value){
      initial = moment(this.value).format("DD/MM/YYYY");
    }
    var arrows;
    if (KTUtil.isRTL()) {
        arrows = {
            leftArrow: '<i class="la la-angle-right"></i>',
            rightArrow: '<i class="la la-angle-left"></i>'
        }
    } else {
        arrows = {
            leftArrow: '<i class="la la-angle-left"></i>',
            rightArrow: '<i class="la la-angle-right"></i>'
        }
    }

    var _options = Object.assign({
      rtl: KTUtil.isRTL(),
      todayBtn: "linked",
      todayHighlight: true,
      autoclose: true,
      templates: arrows,
      zIndexOffset: 100,
      format: 'dd/mm/yyyy'
    }, this.options);
    return {
      initial,
      opts: _options,
    }
  },
  watch: {
    value: function(val){
      if (this.initial == ""){
        //khi co attr disable, kể cả == false thì cũng sẽ k hiện giá trị.
        //phải fix bằng cách set initial.
        this.initial = moment(val).format("DD/MM/YYYY");
      }
      $(this.$refs.picker).datepicker('update', moment(val).toDate());
    }
  },
  mounted: function(){
    var picker = $(this.$refs.picker);
    var that = this;
    picker.datepicker(this.opts).on('changeDate', ev => {
      that.$emit('input', ev.date);
      that.$emit('change', ev.date);
    })
  },
  methods: {
    input_changed(a){
      let date = moment(this.initial, "DD/MM/YYYY").toDate();
      this.$emit('input', date);
      this.$emit('change', date);
    }
  }
})

Vue.component("datasource", {
  template: '<div ref="self"><slot v-bind:items="display_items" :onfilter="onfilter" :column="column" :meta="meta" :sort="sort" :toggle_all="toggle_all" :all_checked="all_checked"></slot>' + 
  '<slot name="pager" :paging="paging" :read="read"><el-pagination layout="sizes, prev, pager, next, total" :total="paging.total" :current-page.sync="paging.page" :page-size.sync="paging.perpage" @current-change="page_change()" @size-change="page_change()"></el-pagination></slot>' + 
  '</div>',
  props: ['model', 'domains', 'options', 'perpage', 'url-read', 'method', 'readOnMount', 'onread'],
  data: function(){
    return {
      busy: false,
      all_checked: false,
      model: this.model,
      paging: {
        total: 0, page: 1, perpage: this.perpage || 20
      },
      meta: {display_from: 0, display_to: 0, total: 0},
      options_: this.options || {},
      items: []
    }
  },
  watch:{
    domains: {
      deep: true,
      handler: function(newVal){
        this.read();
      }
    }
  },
  computed: {
    display_items: function(){
      if (!this.client_paging){
        return this.items;
      }
      let skip = (this.paging.page - 1) * this.paging.perpage;
      return this.items.slice(skip, skip + this.paging.perpage);
    },
    client_paging: function(){
      return this.options && this.options.client_paging;
    }
  },
  mounted: function(){
    //do not search on mounted. this make unwanted request when the domains is not populated.
    if (!this.domains || this.readOnMount == true){
      this.read();
    }
  },
  methods: {
    sort: function(e){
      if (!this.client_paging){
        if (e.direction != 'none'){
          if (Array.isArray(e.field)){
            this.options.orderBy = e.field.slice();
            this.options.orderBy.splice(1, 0, e.direction);
          }else{
            this.options.orderBy = e.field + " " + e.direction;
          }
        }else{
          delete this.options.orderBy;
        }
        this.read();
      }else{
        if (e.direction == 'asc'){
          this.items = _.sortBy(this.items, e.field);
        }else{
          this.items = _.sortBy(this.items, e.field).reverse();
        }
      }
    },
    remove: function(){
      //remove selected
      var vm = this;
      var selected = this.items.filter(function(e){ return e.selected });
      if (selected.length < 1) return;
      Swal.fire({
        title: 'Are you sure?',
        text: "" + selected.length + ' records will be removed',
        type: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Xóa!',
        cancelButtonText: 'Hủy'
      }).then((result) => {
        if (result.value) {
          if (vm.busy) return;
          vm.busy = true;
          var ids = selected.map(function(e){ 
            if (e.id){
              return e.id
            }
            return e;
          });
          $fn.model.delete(vm.model, ids).then(function(res){
            toastr.success("Records deleted");
            vm.busy = false;
            vm.read();
          }).catch(function(res){
            vm.busy = false;
            toastr.error("Cannot delete selected records!");
          });
        }
      })
    },
    export: function(){
      if (this.busy) return;
      var params = {model: this.model, options: this.options}
      if (this.all_checked){
        params.domains = this.domains;
      }else{
        params.ids = this.items.filter(function(i){ return i.selected}).map(function(e){ return e.id });
        if (params.ids.length < 1){
          toastr.warning("Please select at least one record");
          return;
        }
      }
      this.busy = true;
      var filename = this.model + "-" + moment().format("YYYYMMDD-HHmmss") + ".xlsx";
      var vm = this;
      if (this.method){
        params.method = this.method;
      }
      params.filetype = 'xlsx';
      this.$http.post(resources.EXPORT, params, {responseType: 'blob'}).then(function(res){
          vm.busy = false;
          res.blob().then((blob, e) => {
            var link = document.createElement('a');
            link.href = window.URL.createObjectURL(blob);
            link.download = filename;
            link.click();
          })
          return true;
      }).catch(function(res){
          toastr.error(res.message || "failed");
          vm.busy = false;
          return false;
      });
    },
    column(name){
      if (!Array.isArray(this.meta.columns)) return null;
      return this.meta.columns.find(c => c.name == name)
    },
    onfilter(column, value){
      let domain = this.domains.find(d => d[0] == column);
      if (domain){
        domain[1] = '=';
        domain[2] = value;
        this.read();
      }else{
        this.domains.push([column, '=', value])
      }
    },
    select_all(val){
      this.all_checked = val;
      for(var i=0; i<this.items.length; i++){
        this.items[i].selected = this.all_checked
      }
    },
    selected(){
      return this.items.filter(item => item.selected);
    },
    toggle_all: function(){
      this.all_checked = !this.all_checked;
      for(var i=0; i<this.items.length; i++){
        this.items[i].selected = this.all_checked
      }
    },
    page_change: function(){
      if (!this.client_paging){
        this.read();
      }
    },
    get: function(id){
      return this.$http.post(resources.READ, {model: this.model, id});
    },
    save: function(data, cb){
      if (this.busy) return;
      this.busy = true;
      var vm = this;
      this.$http.post(resources.WRITE, {
        model:  vm.model,
        args: data
      }).then(function(res){
        vm.busy = false;
        if (res.body.ok){
          toastr.success(res.body.message);
          vm.read();
          vm.$emit("saved", res.body);
          if (cb){ cb(null, res.body); }
        }else{
          toastr.error(res.body.message || "failed");  
          if (cb){ cb(res.body); }
        }
      }, function(res){
        vm.busy = false;
        if (cb){ cb(res.body); }
        toastr.error(res.body.message || "failed");
      })
    },
    read: function(domains){
      if (!this.model) return;
      if (this.busy) return;
      this.busy = true;
      this._block();
      var vm = this;
      if (!this.options) {
        this.options = {};
      }
      domains = domains || this.domains;
      if (this.method){
        return this.$http.post(resources.EXECUTE, {
          model: vm.model, 
          method: this.method, 
          args: [domains, Object.assign(vm.options, {page: vm.paging.page, perpage: vm.paging.perpage})]
        }).then(function(res){
          vm.allChecked = false;
          vm.busy = false;
          if (res.body.ok){
            vm.$emit('read', res.body.result);
            vm.meta = Object.assign(vm.meta, res.body.result.meta);
            vm.meta.display_from = (vm.meta.page - 1) * vm.meta.perpage + 1;
            vm.meta.display_to = vm.meta.display_from + res.body.result.items.length - 1;
            vm.items = res.body.result.items.map(i => {
              i.selected = false;
              return i;
            });
            if (vm.onread){
              vm.onread(vm.items);
            }
            vm.paging.total = res.body.result.meta.total;
          }
          vm._unblock();
        }, function(res){
          vm.busy = false;
          vm._unblock();
        })  
      }
      return this.$http.post(this.urlRead || resources.SEARCH, {
        model: vm.model, 
        domains, 
        options: vm.options,
        page: vm.paging.page,
        perpage: vm.paging.perpage
      }).then(function(res){
        vm.allChecked = false;
        vm.busy = false;
        vm.$emit('read', res.body);
        vm.meta = Object.assign(vm.meta, res.body.meta);
        vm.meta.display_from = (vm.meta.page - 1) * vm.meta.perpage + 1;
        vm.meta.display_to = vm.meta.display_from + res.body.data.length - 1;
        vm.items = res.body.data.map(i => {
          i.selected = false;
          return i;
        });
        if (vm.onread){
          vm.onread(vm.items);
        }
        vm.paging.total = res.body.meta.total;
        vm._unblock();
      }, function(res){
        vm.busy = false;
        vm._unblock();
      })
    },
    _block: function(text){
      text = text || "Please wait..."
      KTApp.block(this.$refs.self, {
          overlayColor: "#000000",
          type: "v2",
          state: "success",
          message: text
      })
    },
    _unblock: function(){KTApp.unblock(this.$refs.self)}
    //end methods
  }
})

Vue.component("print-dialog", {
  template: `<span v-if="hastemplate"><button class="btn" :class="buttonClass" :title="title" @click="dialog=true"><i :class="icon" v-if="icon"></i>{{text}}</button>
  <el-dialog append-to-body :title="title" :visible.sync="dialog" width="30%"><div class="form-group"><select class="form-control" v-model="template">
  <option v-for="t in templates" :value="t.id">{{t.name}}</option></select></div><span class="dialog-footer" slot="footer">
  <button class="btn btn-secondary" @click="cancel">Cancel</button><button class="btn btn-primary kt-margin-l-10" @click="_print('excel')">Excel</button>
  <button class="btn btn-primary kt-margin-l-10" @click="_print('pdf')">PDF</button>
  <button class="btn btn-primary kt-margin-l-10" @click="_print('print')">Print</button></span></el-dialog>
  </span>`,
  props: {
    model: {},
    text: {type: String},
    icon: {default: {fa: true, 'fa-print': true}},
    buttonClass: {default: {'btn-icon': true, 'btn-secondary': true}},
    title: {type: String},
    category: {type: String},
    recordid: {},
    onprint: {},
    args: {type: Object},
  },
  data: function(){
    return {
      busy: false,
      dialog: false,
      all_checked: false,
      model: this.model,
      templates: [],
      hastemplate: false,
      template: 0
    }
  },
  watch: {
    category: function(val){
      this.read();
    }
  },
  mounted: function(){
    this.read();
  },
  methods: {
    cancel: function(){
      this.dialog = false;
    },
    show(){
      this.dialog = true;
    },
    _print: function(f){
      toastr.info('Đang tải file, vui lòng chờ...')
      if (this.onprint && typeof this.onprint == 'function'){
        return this.onprint(this.template, f);
      }
      if (!this.recordid){return}
      var format = "excel";
      var base_url = "/system/model/print?model=" + this.model + "&id=" + this.recordid + "&template=" + this.template;
      if (this.args){
        let extra = [];
        for(let arg in this.args){
          let val = this.args[arg];
          if (val instanceof Date){
            val = moment(val).format('YYYY-MM-DD HH:mm:ss')
          }
          if (Array.isArray(val)){
            for(let i of val){
              extra.push(arg + '=' + i);    
            }
          }else{
            extra.push(arg + '=' + val);
          }
        }
        if (extra.length > 0){
          base_url += '&' + extra.join('&');
        }
      }
      const link = document.createElement('a');
      switch(f){
        case 'print': 
        printJS(base_url + "&format=pdf");
        return;
        break;
        case 'pdf': 
        format = "pdf";
        break;
        default:
          format="excel";
          link.setAttribute('download', '');
          break;
      }
      link.href = base_url + "&format=" + format;
      document.body.appendChild(link)
      link.click();
      this.dialog = false;
    },
    read: function(domains){
      var vm = this;
      domains = domains || this.domains;
      this.$http.post(resources.SEARCH, {
        model: "res.printable", 
        domains: [['category', '=', this.category]], 
        options: {fetchall: true}
      }).then(function(res){
        vm.templates = res.body.data;
        vm.hastemplate = vm.templates.length > 0;
        if (vm.templates.length > 0){
          vm.template = vm.templates[0].id;
        }
      }, function(res){
      })
    }
    //end methods
  }
})

Vue.component("daterange", {
  template: '<div class="input-group" ref="picker"><input class="form-control" type="text" readonly :placeholder="placeholder" v-model="range"><div class="input-group-append"><span class="input-group-text"><i class="la la-calendar-check-o"></i></span></div></div></div>',
  props: ["value", "placement", "placeholder"],
  data: function(){
    var value = this.value || {};
    var range = "";
    if (value.start && value.end){
      range = moment(value.start).format('DD/MM/YYYY') + ' - ' + moment(value.end).format('DD/MM/YYYY');
    }
    return {
      range,
      picker: {},
      start: moment(value.start) || moment(),
      end: moment(value.end) || moment(),
      placement: this.placement || "left"
    }
  },
  watch: {
    value: function(val){
        if (val.start && val.end){
          var range = moment(val.start).format('DD/MM/YYYY') + ' - ' + moment(val.end).format('DD/MM/YYYY');
          if (range != this.range){
            this.range = range;
            var picker = this.picker.data('daterangepicker');
            picker.setStartDate(moment(val.start));
            picker.setEndDate(moment(val.end));
          }
        }else{
          var start = moment();
          this.range = start.format('DD/MM/YYYY') + ' - ' + start.format('DD/MM/YYYY');
          var picker = this.picker.data('daterangepicker');
          picker.setStartDate(start);
          picker.setEndDate(start);
          this.$emit('input', { start: start.startOf('day').toDate(), end: start.endOf('day').toDate() });
        }
    }
  },
  mounted: function(){
    this.picker = $(this.$refs.picker);
    var that = this;

    function cb(start, end, label) {
      this.start = start;
      this.end = end;
      that.range = start.format('DD/MM/YYYY') + ' - ' + end.format('DD/MM/YYYY');
      that.$emit('input', { start: start.startOf('day').toDate(), end: end.endOf('day').toDate() });
    }
    
    this.picker.daterangepicker({
      direction: KTUtil.isRTL(),
      startDate: this.start,
      endDate: this.end,
      showDropdowns: true,
      opens: this.placement,
      locale: {
        applyLabel: 'Chọn',
        cancelLabel: 'Chọn lại',
        fromLabel: 'Từ',
        toLabel: 'Tới',
        customRangeLabel: 'Tùy chọn',
        daysOfWeek: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
        monthNames: ['Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'],
        firstDay: 1
      }
    }, cb);
    //cb(start, end, '');
  },
  methods: {
    //end methods
  }
})

Vue.component("domain-input", {
  template: "#tplDomainInput",
  props: ['value', 'placeholder', "title"],
  data: function(){
    return {
      placeholder: this.placeholder,
      domains: this.value,
      modal: {
        visible: false
      }
    }
  },
  computed: {
    display_value: function(){
      return JSON.stringify(this.domains);
    }
  },
  watch: {
    value: function(val){
        this.domains = val;
    }
  },
  methods: {
    add: function(){
      this.domains.push(["", "=", ""]);
    },
    remove: function(index){
      this.domains = this.domains.splice(index, 1);
    },
    ok: function(){
      this.$emit("input", this.domains);
      this.modal.visible = false;
    },
    closeHandler: function(){
      this.$emit("input", this.domains);
      this.modal.visible = false;
    },
    show: function(){
      this.modal.visible = true;
    }
    //end of methods
  }
})

Vue.component('cleave', {
  name: 'cleave',
  render(el) {
    return el('input', {
      attrs: {
        type: 'text',
        value: this.value// Cleave.js will set this as initial value
      },
      on: {
        blur: this.onBlur,
        keyup: this.onKeyup,
      }
    })
  },
  props: {
    value: {
      default: null,
      required: true,
      validator(value) {
        return value === null || typeof value === 'string' || value instanceof String || typeof value === 'number'
      }
    },
    options: {
      type: Object,
      default: () => ({})
    },
    numeral: {type: Boolean, default: true},
    vnstyle: {type: Boolean, default: true},
    raw: {
      type: Boolean,
      default: true
    },
  },
  data() {
    return {
      cleave: null,
      onValueChangedFn: null,
    }
  },
  created(){
    if (this.vnstyle){
      this.options.numeralDecimalMark = ',';
      this.options.delimiter = '.';
      if (typeof this.value == 'string'){
        this.value = parseFloat(this.value);
      }
      if (typeof this.value == 'number'){
        this.value = $fn.format.number(this.value, '0.[000000]')
      }
    }
  },
  mounted() {
    if (this.cleave) return;
    if (this.numeral){
      this.options.numeral = true;
    }
    this.cleave = new Cleave(this.$el, this.getOptions(this.options));
  },
  methods: {
    getOptions(options) {
      this.onValueChangedFn = options.onValueChanged;
      return Object.assign({}, options, {
        onValueChanged: this.onValueChanged
      });
    },
    onValueChanged(event) {
      let value = this.raw ? event.target.rawValue : event.target.value;
      if (this.numeral || this.options.numeral){
        value = parseFloat(value);
      }
      this.$emit('input', value);
      this.$emit('change', value);
      if (typeof this.onValueChangedFn === 'function') {
        this.onValueChangedFn.call(this, event)
      }
    },
    onBlur(event) {
      this.$emit('blur', this.value)
    },
    onKeyup(event) {
      this.$emit('keyup', event, this.value)
    }
  },
  watch: {
    options: {
      deep: true,
      handler(newOptions) {
        this.cleave.destroy();
        this.cleave = new Cleave(this.$el, this.getOptions(newOptions));
        this.cleave.setRawValue(this.value)
      }
    },
    value(newValue) {
      if (!this.cleave) return;
      if (this.raw && newValue === this.cleave.getRawValue()) return;
      if (!this.raw && newValue === this.$el.value) return;
      this.cleave.setRawValue(newValue);
    }
  },
  beforeDestroy() {
    if (!this.cleave) return;

    this.cleave.destroy();
    this.cleave = null;
    this.onValueChangedFn = null;
  }
})

Vue.component("file-input", {
  // XECA (ADR XK-0007): tải thẳng lên /system/upload (lưu qua app.storage) thay cho elFinder —
  // elFinder chỉ chạy trên đĩa local, tắt khi lưu object storage.
  template: '<div class="input-group"><input type="text" v-model="val" class="form-control" @change="onchange"/><input type="file" ref="file" accept="image/*" style="display:none" @change="upload"/><div class="input-group-append"><button type="button" @click="browse" class="btn btn-primary" :disabled="uploading">{{ uploading ? \'Đang tải…\' : \'Chọn file\' }}</button></div></div>',
  props: ['value'],
  data: function(){
    return {
      val: this.value,
      file: {url: this.value},
      uploading: false
    }
  },
  watch: {
    value: function(val){
      this.val = val;
    }
  },
  methods: {
    onchange: function(){
      this.$emit('input', this.val);
    },
    browse: function(){
      this.$refs.file.click();
    },
    upload: function(ev){
      var vm = this, f = ev.target.files[0];
      if (!f) return;
      var fd = new FormData();
      fd.append('file', f);
      vm.uploading = true;
      fetch('/system/upload?type=image', {method: 'POST', body: fd, credentials: 'same-origin'})
        .then(function(r){ return r.json().then(function(body){ if (!r.ok) throw new Error(body.message || 'Tải file thất bại'); return body; }); })
        .then(function(body){
          vm.val = body.url;
          vm.file = body;
          vm.onchange();
        })
        .catch(function(e){ if (window.toastr) toastr.error(e.message); else alert(e.message); })
        .then(function(){ vm.uploading = false; ev.target.value = ''; });
    }
    //end of methods
  }
})
Vue.component("label-money", {
  template: '<span :class="_cls">{{$fn.format.money(value)}}</span>',
  props: {
    value: {type: Number}
  },
  data: function(){
    return {
    }
  },
  computed: {
    _cls: function(){
      return {
        'text-success': this.value >= 0,
        'text-danger': this.value < 0,
      }
    }
  },
  methods: {
    //end of methods
  }
})

Vue.directive('auto-select', {
  bind: function(el){
    const handler = function(){
      el.select();
    }
    el.__vueSelectOnFocus = el.select(); 
    el.addEventListener('focus', handler);
  },
  unbind: function(el){
    el.removeEventListener(el.__vueSelectOnFocus);
    el.__vueSelectOnFocus = null;
  }
})

Vue.component("product-tag", {
  template: '<span v-show="show" class="kt-badge kt-badge--warning kt-badge--inline kt-badge--pill kt-badge--rounded" style="margin-right: 3px;">{{label}}</span>',
  props: ['product', 'prefix'],
  data: function(){
    return {
      pre: this.prefix || ''
    }
  },
  watch: {
    value: function(val){
      this.val = val;
    }
  },
  computed: {
    show(){
      return this.product[this.pre + 'catalog_page'] == 'SP_TAM' || 
        this.product[this.pre + 'salable'] === false || 
        this.product[this.pre + 'purchasable'] === false;
    },
    label(){
      if (this.product[this.pre + 'catalog_page'] == 'SP_TAM'){
        return 'SP Tạm';
      }
      let s = this.product[this.pre + 'salable'] === false;
      let p = this.product[this.pre + 'purchasable'] === false;
      if (s && p){
        return 'Ngừng kinh doanh';
      }
      if (s){
        return 'Ngừng bán';
      }
      if (p){
        return 'Ngừng mua';
      }
      return '';
    }
  }
})