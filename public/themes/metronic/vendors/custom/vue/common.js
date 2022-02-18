Vue.filter('number', function (value) {
    if (!value || isNaN(value)){
        return '-';
    }
    if (typeof value === 'string'){
        value = parseFloat(value);
    }
    var format = '0,0.[00]';
    return numeral(value).format(format);
});
Vue.filter('date', function (value) {
    if (!value){ return ""; }
    return moment(value).format('DD/MM/YYYY');
});
Vue.filter('datetime', function (value) {
    if (!value){ return ""; }
    return moment(value).format('DD/MM/YYYY h:mm:ss a');
});
Vue.filter('unix', function (value, format) {
    format = format || 'DD/MM/YYYY h:mm:ss a';
    if (format == 'day') {
        format = 'DD/MM/YYYY';
    }
    return moment.unix(value).format(format);
});
Vue.filter('size', function (bytes) {
    var thresh = 1024;
    if (Math.abs(bytes) < thresh) {
        return bytes + ' B';
    }
    var units = ['kB', 'MB', 'GB', 'TB', 'PB', 'EB', 'ZB', 'YB'];
    var u = -1;
    do {
        bytes /= thresh;
        ++u;
    } while (Math.abs(bytes) >= thresh && u < units.length - 1);
    return bytes.toFixed(1) + ' ' + units[u];
});

(function () {
    var options = {
        lines: {
            show: true
        },
        points: {
            show: true
        },
        xaxis: {
            mode: "time",
            minTickSize: [1, "day"],
            timeformat: "%d/%m",
            timezone: "browser"
        },
        yaxis: {
            tickFormatter: function (val, axis) {
                var f = axis.tickSize > 10000 ? 0 : 1;
                if (val >= 10E9) return ((val / 10E8).toFixed(f) + 'B');
                if (val >= 10E6) return ((val / 10E5).toFixed(f) + 'M');
                if (val >= 10E3) return ((val / 10E2).toFixed(f) + 'K');
                if (axis.tickSize < 1) return val.toFixed(1);
                return val;
            },
            min: 0
        },
        grid: { hoverable: true },
        tooltip: {
            show: true,
            content: "<strong>%s</strong> <br/> Ngày: %x; Doanh Số: %y"
        },
        legend: { position: 'nw', show: true }
    }

    Vue.component('chart', {
        template: '<div ref="chart" style="height:280px;"></div>',
        props: ['series'],
        watch: {
            series: function (val, old) {
                $.plot(this.$refs.chart, val, options);
            }
        },
        mounted: function () {
        }
    })
})();
(function () {
    Vue.component('daterange', {
        template: '<div><input ref="dates" type="text" class="form-control datepicker"><span class="fa fa-calendar right form-control-feedback"></span></div>',
        props: ['value'],
        data: function () {
            return {};
        },
        mounted: function () {
            //TODO: if value has value, set it.
            var val = this.value || {};
            var optionSet1 = {
                startDate: val.start || moment().subtract(29, 'days'),
                endDate: val.end || moment(),
                maxDate: moment(),
                dateLimit: {
                    days: 120
                },
                showDropdowns: true,
                showWeekNumbers: true,
                timePicker: false,
                timePickerIncrement: 1,
                timePicker12Hour: true,
                ranges: {
                    'Hôm nay': [moment(), moment()],
                    'Hôm qua': [moment().subtract(1, 'days'), moment().subtract(1, 'days')],
                    '7 Ngày': [moment().subtract(6, 'days'), moment()],
                    '30 Ngày': [moment().subtract(29, 'days'), moment()],
                    'Tháng này': [moment().startOf('month'), moment().endOf('month')],
                    'Tháng trước': [moment().subtract(1, 'month').startOf('month'), moment().subtract(1, 'month').endOf('month')]
                },
                opens: 'right',
                buttonClasses: ['btn btn-default'],
                applyClass: 'btn-small btn-primary',
                cancelClass: 'btn-small',
                format: 'MM/DD/YYYY',
                separator: ' tới ',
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
            };

            var com = this;
            $(this.$refs.dates).daterangepicker(optionSet1, function (start, end, label) {
                com.$emit('input', { start: start.startOf('day'), end: end.endOf('day') });
            });
            //init.
            //set default value
            com.$emit('input', { start: optionSet1.startDate.startOf('day'), end: optionSet1.endDate.endOf('day') });
        }
    })
})();
(function () {
    Vue.component('singledate', {
        template: '<div class="form-group has-feedback"><input ref="date" type="text" class="form-control"><span class="fa fa-calendar-o form-control-feedback right"></span></div>',
        props: ['value', 'options', 'mode'],
        data: function () {
            var data = {};

            return data;
        },
        watch: {
            value: function (v) {
                $(this.$refs.date).data('daterangepicker').setStartDate(moment.unix(v));
            }
        },
        mounted: function () {
            var _start = this.value ? moment.unix(this.value) : moment();
            if (!this.value) {
                this.$emit("input", _start.startOf('day').unix());
            }
            var optionSet1 = {
                singleDatePicker: true,
                startDate: _start,
                separator: ' tới ',
                locale: {
                    applyLabel: 'Chọn',
                    cancelLabel: 'Chọn lại',
                    fromLabel: 'Từ',
                    toLabel: 'Tới',
                    format: 'DD/MM/YYYY',
                    customRangeLabel: 'Tùy chọn',
                    daysOfWeek: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
                    monthNames: ['Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'],
                    firstDay: 1
                }
            };
            if (this.mode == 'future') {
                optionSet1.minDate = moment();
            }
            var com = this;
            $(this.$refs.date).daterangepicker(optionSet1, function (start, end, label) {
                com.$emit('input', start.startOf('day').unix());
            });
        }
    })
})();
(function () {
    var _data = {};
    Vue.component('summernote', {
        template: '<textarea ref="notes" type="text">{{value}}</textarea>',
        props: ['value', 'options'],
        data: function () {
            return _data;
        },
        mounted: function () {
            var com = this;
            var options = this.options || {};
            options.callbacks = {
                onChange: function (contents, $editable) {
                    com.$emit('input', contents);
                    com.$emit('change', contents);
                }
            }
            $(this.$refs.notes).summernote(options);
        }
    })
})();
(function () {
    var _data = {
        //id: "tinymce"+ new Date().getTime()
    };
    var file_browser = function (field_name, url, type, win) {
        tinymce.activeEditor.windowManager.open({
            file: _data.upload + "?type=" + type,
            title: 'File Browser',
            width: 900,
            height: 450,
            resizable: "yes",
            inline: "yes",
            close_previous: "no"
        }, {
            window: win,
            input: field_name
        });
        return false;
    };
    Vue.component('tinymce', {
        template: '<textarea ref="notes" type="text" v-bind:id="id">{{value}}</textarea>',
        props: ['value', 'upload', 'opts', 'id'],
        data: function () {
            _data.upload = this.upload || false;
            return _data;
        },
        watch: {
            value: function(val){
                tinymce.get(this.id).setContent(val);
            }
        },
        mounted: function () {
            var com = this;
            var opts = Object.assign({
                setup: function (editor) {
                    editor.on('change', function (e) {
                        com.$emit('input', editor.getContent());
                    });
                },
                file_browser_callback: com.upload ? file_browser : false,
                relative_urls: false,
                remove_script_host: true,
                convert_urls: true,
                selector: '#' + com.id,
                theme: 'modern',
                height: 300,
                plugins: [
                    'advlist autolink link image lists charmap print preview hr anchor pagebreak spellchecker',
                    'searchreplace wordcount visualblocks visualchars code fullscreen insertdatetime media nonbreaking',
                    'save table contextmenu directionality emoticons template paste textcolor'
                ],
                toolbar: 'insertfile undo redo | styleselect | bold italic | alignleft aligncenter alignright alignjustify | bullist numlist outdent indent | link image | print preview media fullpage | forecolor backcolor emoticons'
            }, com.opts);
            tinymce.init(opts);
        }
    })
})();
(function () {
    Vue.component('timeago', {
        template: '<span>{{fromnow}}</span>',
        props: ['time', 'interval'],
        data: function () {
            return {
                tick: 1,
                itl: parseInt(this.interval) || 60000,
                loop: null
            };
        },
        computed: {
            fromnow: function () {
                if (this.time > 0 && this.tick) {
                    return moment.unix(this.time).fromNow();
                }
                return "";
            }
        },
        mounted: function () {
            var com = this;
            this.loop = setInterval(function () {
                com.tick = Date.now();
            }, this.itl);
        },
        destroyed: function () {
            clearInterval(this.loop);
        }
    })
})();
function normalise_alias(alias) {
    var str = alias;
    str = str.toLowerCase();
    str = str.replace(/à|á|ạ|ả|ã|â|ầ|ấ|ậ|ẩ|ẫ|ă|ằ|ắ|ặ|ẳ|ẵ/g, "a");
    str = str.replace(/è|é|ẹ|ẻ|ẽ|ê|ề|ế|ệ|ể|ễ/g, "e");
    str = str.replace(/ì|í|ị|ỉ|ĩ/g, "i");
    str = str.replace(/ò|ó|ọ|ỏ|õ|ô|ồ|ố|ộ|ổ|ỗ|ơ|ờ|ớ|ợ|ở|ỡ/g, "o");
    str = str.replace(/ù|ú|ụ|ủ|ũ|ư|ừ|ứ|ự|ử|ữ/g, "u");
    str = str.replace(/ỳ|ý|ỵ|ỷ|ỹ/g, "y");
    str = str.replace(/đ/g, "d");
    str = str.replace(/!|@|%|\^|\*|\(|\)|\+|\=|\<|\>|\?|\/|,|\.|\:|\;|\'|\"|\&|\#|\[|\]|~|\$|_|`|-|{|}|\||\\/g, " ");
    str = str.replace(/ + /g, " ");
    str = str.trim();
    str = str.replace(/ /g, '-');
    return str;
}

(function () {
    Vue.component('slugify', {
        template: '<input type="text" name="address" v-model="val" @change="onChange" v-on:keyup="pristine=false"/>',
        props: ['value', 'source', 'active'],
        data: function () {
            return {
                pristine: true,
                val: this.value,
            }
        },
        watch: {
            'source': function (val) {
                if (this.pristine && this.active) {
                    this.val = normalise_alias(this.source);
                    this.$emit('input', this.val);
                }
            }
        },
        methods: {
            onChange: function () {
                this.$emit('input', this.val);
            }
        }
    })
})();

Vue.component('filter-select', {
    template: '<div class="cell-filter">' +
    '<i class="la la-filter" data-toggle="dropdown" aria-haspopup="true" aria-expanded="false" style="padding: 0 10px;"></i>'+
    '<div class="dropdown-menu" aria-labelledby="dropdownMenuButton">' +
    '<a class="dropdown-item" href="#" v-for="opt in column.options" @click="onselect(opt)">{{opt.text}}</a>' +
    '</div></div>',
    props: {
        column: {type: Object},
    },
    data: function(){
        return {
        }
    },
    methods: {
        onselect(opt){
            this.$emit('select', this.column.name, opt.id);
        }
    }
});

Vue.component('sorting-cell', {
    template: '<th :class="classes"><span @click="_click">{{title}}<i :class="icon" v-if="active"></i></span>' +
    '<filter-select :column="column" @select="onfilter" v-if="column && column.options"/> </th>',
    props: ["field", "title", "column"],
    data: function () {
        return { active: false, direction: 'asc', icon: 'flaticon2-arrow-up', classes: ['my-datatable__cell', 'my-datatable__cell--sort'] }
    },
    mounted: function () {
        var self = this;
        this.$root.$on('sorting', function (e) {
            if (self.field != e.field) {
                self.active = false;
                self.classes = ['my-datatable__cell', 'my-datatable__cell--sort'];
            }
        })
    },
    methods: {
        onfilter(domain, value){
            this.$emit('filter', domain, value);
        },
        _click: function () {
            if (this.active == false) {
                this.active = true;
                this.direction = 'asc';
                this.icon = 'flaticon2-arrow-up'
                this.classes.push('my-datatable__cell--sorted');
                this.$root.$emit('sorting', { field: this.field, direction: this.direction });
                this.$emit('sorting', { field: this.field, direction: this.direction });
            } else {
                if (this.direction == 'asc') {
                    this.direction = 'desc';
                    this.icon = 'flaticon2-arrow-down';
                    this.$root.$emit('sorting', { field: this.field, direction: this.direction });
                    this.$emit('sorting', { field: this.field, direction: this.direction });
                } else {
                    this.active = false;
                    this.classes.pop();
                    this.$emit('sorting', { field: this.field, direction: 'none' });
                }
            }
        }
    }
})