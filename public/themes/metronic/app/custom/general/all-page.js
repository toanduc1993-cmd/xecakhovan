class EventEmitter {
    constructor(){
        this.events = {};
    }

    on(event, handler){
        this.events[event] = this.events[event] || {handlers: []};
        let e = this.events[event];
        if (!e.handlers.find(h => h === handler)){
            e.handlers.push(handler);
        }
    }

    emit(event, ...data){
        if (this.events[event]){
            for(let handler of this.events[event].handlers){
                handler.apply(this, data);
            }
        }
    }
}
var __event = new EventEmitter();

var app = new Vue({
    el: '#kt_quick_panel',
    data: {
        busy: false,
        notifications: [],
        new_count: 0,
    },
    mounted: function(){
        this.load();
    },
    methods: {
        mark_read(item){
            var vm = this;
            this.$http.post(resources.EXECUTE, {
                model: 'sys.notification',
                method: 'mark_read',
                args: [item.id],
            }).then(res => {
                if (res.body.ok){
                    vm.new_count--;
                    if (item.id == 0){
                        vm.new_count = 0
                    }
                    __event.emit('notification_loaded', {new_count: vm.new_count});
                }
            }, res => {
            })
        },
        mark_all_read(){
            this.mark_read({id: 0});
        },
        load(){
            var vm = this;
            this.$http.post(resources.EXECUTE, {
                model: 'sys.notification',
                method: 'mine',
                args: [],
            }).then(res => {
                if (res.body.ok){
                    vm.notifications = res.body.result.notifications;
                    vm.new_count = res.body.result.new_count;
                    __event.emit('notification_loaded', res.body.result);
                }
            }, res => {

            })
        }
    }
});
var app = new Vue({
    el: '#kt_header',
    data: {
        busy: false,
        new_noti: false,
        _keyup_timeout: null,
        qs_keyword: '',
        qs_result: {
            navigations: []
        }
    },
    mounted: function(){
        var vm = this;
        __event.on('notification_loaded', function(data){
            vm.new_noti = data.new_count > 0;
        })
    },
    computed: {
        has_result(){
            return this.qs_result && this.qs_result.navigations.length > 0;
        }
    },
    methods: {
        quicksearch(evt){
            let vm = this;
            clearTimeout(this._keyup_timeout);
            this._keyup_timeout = setTimeout(function(){
                vm._search();
            }, 200);
        },
        _search(){
            this.$http.get('/system/res/quicksearch?q=' + this.qs_keyword).then(res => {
                this.qs_result = res.body;
                console.log(res.body);
            }, res => {

            })
        }
    }
});