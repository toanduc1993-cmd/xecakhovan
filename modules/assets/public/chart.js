Vue.component('chart-pie', {
    template: '<div ref="chart"></div>',
    name: 'chartPie',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: {type: Array, default: []},
        title: { type: String, default: "" },
        getdata: {},
    },
    data: function () {
        return {
            busy: false,
            plot: null,
            x: this.config.x,
            y: this.config.y,
            seri: this.config.seri,
            report: this.config.report,
            chartopts: {},
        };
    },
    mounted: function () {
        this.init();
        this.load_data();
    },
    watch: {
        dates_start: function () {
            this.load_data();
        },
        dates_end: function () {
            this.load_data();
        },
        config: function(){
            this.load_data();
        },
        domains: function(){
            this.load_data();
        },
    },
    methods: {
        labelFormatter(label, series) {
            return (
                "<div style='font-size:8pt; text-align:center; padding:2px; color:white; font-weight: bold'>" +
                Math.round(series.percent) +
                "%</div>"
            );
        },
        init() {
            let default_opts = {
                series: {
                    shadowSize: 0, // Drawing is faster without shadows
                    pie: {
                        show: true,
                        radius: 1,
                        combine: {
                            color: "#999",
                            threshold: 0.01,
                        },
                        label: {
                            show: true,
                            radius: 3 / 4,
                            formatter: this.labelFormatter,
                            threshold: 0.05, //an nhung muc < 5%
                            background: {
                                opacity: 0.0,
                            },
                        },
                    },
                },
                grid: { hoverable: true },
                legend: { show: true },
                tooltip: {
                    show: true,
                    content: (a, b, c) => {
                        return "<strong>" + c.toLocaleString() + "</strong> - " + a;
                    },
                },
            }
            this.chartopts = _.merge(default_opts, this.config.chart);
            this.plot = $.plot(this.$refs.chart, [{ label: "no data", data: 0 }], this.chartopts);
        },
        async load_data() {
            if (this.busy) return;
            this.busy = true;
            let d = Array.isArray(this.config.domains) ? this.config.domains : [];
            let domains = d.concat(this.domains);
            let raw;
            if (this.getdata && typeof this.getdata == 'function'){
                raw = await this.getdata({
                    report_id: this.report,
                    fetchall: true,
                    domains,
                    options: {
                        dates_start: this.dates_start,
                        dates_end: this.dates_end,
                    }
                });
            }else{
                let res = await this.$http.post(Route.url('rp-data'), {
                    report_id: this.report,
                    fetchall: true,
                    domains,
                    options: {
                        dates_start: this.dates_start,
                        dates_end: this.dates_end,
                    }
                });
                raw = res.body.data;
            }
            this.busy = false;
            let series = {};
            let total = raw.reduce((prev, item) => {
                return prev + parseFloat(item[this.y]);
            }, 0);
            if (total > 0) {
                for (let row of raw) {
                    let seri_name = row[this.seri];
                    series[seri_name] = series[seri_name] || {
                        label: seri_name,
                        data: row[this.y],
                    };
                    //series[seri_name].data = (row[this.y] / total).toFixed(2);
                }
            }
            if (Object.values(series).length > 0){
                this.plot = $.plot(this.$refs.chart, Object.values(series), this.chartopts);
            }else{
                this.plot = $.plot(this.$refs.chart, [{ label: "no data", data: 0 }], this.chartopts);
            }
            this.plot.setupGrid();
            this.plot.draw();
        },
    },
})

async function fetch_data(com){
    let cached = {};
    let series = [];
    if (!com.config.data){
        //backward compatible
        com.config.data = [
            {
                x: com.x,
                y: com.y,
                report: com.report,
                seri: com.seri,
                label: com.seri,
                domains: com.config.domains,
            }
        ]
    }
    for(let data_source of com.config.data){
        data_source.cached = cached;
        let seri = await fetch_report_data(com, data_source);
        series = series.concat(seri);
    }
    return series;
}

async function fetch_report_data(com, config){
    let raw;
    if (config.cached[config.report]){
        raw = config.cached[config.report];
    }else{
        const d = Array.isArray(config.domains) ? config.domains : [];
        let res = await com.$http.post(Route.url('rp-data'), {
            report_id: config.report,
            fetchall: true,
            domains: d.concat(com.domains),
            options: {
                dates_start: com.dates_start,
                dates_end: com.dates_end,
            }
        });
        raw = res.body.data;
        config.cached[config.report] = raw;
    }
    let offset = config.xoffset || 0;
    let series = {
    };
    for (let row of raw) {
        let seri_label = config.label;
        if (config.seri){
            seri_label = row[config.seri] || config.label;
        }
        if (!series[seri_label]){
            series[seri_label] = {
                label: seri_label,
                yaxis: config.yaxis,
                bars: config.bars,
                points: config.points,
                lines: config.lines,
                data: []
            }
        }
        series[seri_label].data.push([
            com.chartopts.xaxis.mode == 'time' ? moment(row[config.x]).valueOf() + offset : row[config.x],
            parseInt(row[config.y]),
        ]);
    }

    //set gia tri = 0 neu bi thieu voi time series
    if (com.config.timeseries){
        let series_keys = Object.keys(series);
        let start_key = moment(com.dates_start).startOf("day").valueOf();
        let end_key = moment(com.dates_end).valueOf();
        let one_day = moment.duration(1, "days").as("milliseconds");
        let day_count = Math.round((end_key - start_key) / one_day);
        let now = moment().valueOf();
        for (let s of series_keys) {
            let data = series[s].data;
            for (let i = 0; i <= day_count; i++) {
                let k = start_key + i * one_day;
                if (k > now) {
                    break;
                }
                if (!data.find((x) => x[0] == k)) {
                    data.push([k, 0]);
                }
            }
            //sort data to make stack option works
            series[s].data = data.sort((a, b) => a[0] - b[0]);
        }
    }
    return Object.values(series);
}

Vue.component('chart-plot', {
    template: '<div ref="chart"></div>',
    name: 'chartPlot',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: {type: Array, default: []},
        title: { type: String, default: "" },
    },
    data: function () {
        return {
            busy: false,
            plot: null,
            x: this.config.timeseries || this.config.x,
            y: this.config.y,
            seri: this.config.seri,
            report: this.config.report,
            chartopts: {},
        };
    },
    mounted: function () {
        this.init();
        this.load_data();
    },
    watch: {
        dates_start: function () {
            this.load_data();
        },
        dates_end: function () {
            this.load_data();
        },
        config: function(){
            this.load_data();
        },
        domains: function(){
            this.load_data();
        },
    },
    methods: {
        labelFormatter(label, series) {
            return (
                "<div style='font-size:8pt; text-align:center; padding:2px; color:white; font-weight: bold'>" +
                Math.round(series.percent) +
                "%</div>"
            );
        },
        init() {
            let default_opts = {
                series: {
                    stack: this.config.stack || false,
                    lines: {
                        show: true,
                        fill: this.config.fill_line || false,
                    },
                    shadowSize: 0, // Drawing is faster without shadows
                },
                grid: { hoverable: true },
                legend: { position: "nw" },
                yaxis: {
                    min: 0,
                    tickFormatter: (n, axis, precision) => {
                        let steps = [
                            [1e12, "T"],
                            [1e9, "B"],
                            [1e6, "M"],
                            [1000, "k"],
                        ];
                        for (let step of steps) {
                            if (n >= step[0]) {
                                return (n / step[0]).toFixed(1) + step[1];
                            }
                        }
                        return n.toFixed(precision);
                    },
                },
                xaxis: {
                    mode: "time",
                    minTickSize: [1, "second"],
                    timezone: "browser",
                },
                tooltip: {
                    show: true,
                    content: (a, b, c) => {
                        return (
                            "%s: <strong>" + c.toLocaleString() + "</strong><br/> %x"
                        );
                    },
                },
            }
            this.chartopts = _.merge(default_opts, this.config.chart);
            this.plot = $.plot(this.$refs.chart, [], this.chartopts);
        },
        async load_data(){
            try {
                if (this.busy) return;
                this.busy = true;
                let series = await fetch_data(this);
                this.plot = $.plot(this.$refs.chart, series, this.chartopts);
                this.plot.setupGrid();
                this.plot.draw();  
            } catch (error) {
                console.log(error);
            } finally{
                this.busy = false;
            }
        },
        async load_data_() {
            if (this.busy) return;
            this.busy = true;
            let domains = this.domains;
            this.$http.post(Route.url('rp-data'), {
                report_id: this.report,
                fetchall: true,
                domains,
                options: {
                    dates_start: this.dates_start,
                    dates_end: this.dates_end,
                }
            }).then(function (res) {
                this.busy = false;
                let raw = res.body.data;
                let series = {};
                for (let row of raw) {
                    let seri_name = row[this.seri] || this.seri;
                    series[seri_name] = series[seri_name] || {
                        label: seri_name,
                        data: [],
                    };
                    series[seri_name].data.push([
                        this.chartopts.xaxis.mode == 'time' ? moment(row[this.x]).valueOf() : row[this.x],
                        parseInt(row[this.y]),
                    ]);
                }

                //set gia tri = 0 neu bi thieu voi time series
                if (this.config.timeseries){
                    let series_keys = Object.keys(series);
                    let start_key = moment(this.dates_start).startOf("day").valueOf();
                    let end_key = moment(this.dates_end).valueOf();
                    let one_day = moment.duration(1, "days").as("milliseconds");
                    let day_count = Math.round((end_key - start_key) / one_day);
                    let now = moment().valueOf();
                    for (let s of series_keys) {
                        let data = series[s].data;
                        for (let i = 0; i <= day_count; i++) {
                            let k = start_key + i * one_day;
                            if (k > now) {
                                break;
                            }
                            if (!data.find((x) => x[0] == k)) {
                                data.push([k, 0]);
                            }
                        }
                        //sort data to make stack option works
                        series[s].data = data.sort((a, b) => a[0] - b[0]);
                    }
                }
                this.plot = $.plot(this.$refs.chart, Object.values(series), this.chartopts);
                this.plot.setupGrid();
                this.plot.draw();
            }).catch(function (res) {

            });
        },
    },
})

Vue.component('chart-number', {
    template: '<div class="text-center"><h3 class="display-1">{{format_label(current)}}</h3><h3 class="kt-font-success" v-if="diff > 0">+{{percent}}%</h3><h3 class="kt-font-danger" v-if="diff < 0">{{percent}}%</h3></div>',
    name: 'chartNumber',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: {type: Array, default: []},
        title: { type: String, default: "" },
    },
    data: function () {
        return {
            busy: false,
            plot: null,
            report: this.config.report,
            y: this.config.y,
            current: 0,
            prev: null,
            chartopts: {},
            diff: 0,
            percent: 0,
        };
    },
    mounted: function () {
        this.init();
        this.load_data();
    },
    watch: {
        dates_start: function () {
            this.load_data();
        },
        dates_end: function () {
            this.load_data();
        },
        config: function(){
            this.load_data();
        },
        domains: function(){
            this.load_data();
        },
    },
    methods: {
        init() {
            
        },
        load_report_data(from, to){
            const d = Array.isArray(this.config.domains) ? this.config.domains : [];
            let domains = d.concat(this.domains);
            return this.$http.post(Route.url('rp-data'), {
                report_id: this.report,
                fetchall: true,
                domains,
                options: {
                    dates_start: from,
                    dates_end: to,
                }
            }).then(res => {
                return res.body.data[0]
            })
        },
        format_label(n){
            let steps = [
                [1e12, "T"],
                [1e9, "B"],
                [1e6, "M"],
            ];
            for (let step of steps) {
                if (n >= step[0]) {
                    return $fn.round(n / step[0], 2) + step[1];
                }
            }
            return $fn.round(n, 0);
        },
        async load_data() {
            if (this.busy) return;
            this.busy = true;
            let curr = await this.load_report_data(this.dates_start, this.dates_end);
            this.current = curr[this.y];

            //khong so sanh voi ky truoc
            if (this.config.growth != false){
                let start = moment(this.dates_start).valueOf();
                let end = moment(this.dates_end).valueOf();
                let prev_end = moment(start - 1);
                let prev_start = moment(start - 1 - (end - start));
                let prev = await this.load_report_data(prev_start, prev_end);
                this.prev = prev[this.y];
            }

            this.busy = false;
            if (this.prev > 0){
                this.diff = this.current - this.prev;
                this.percent = $fn.round(this.diff * 100/ this.prev, 2);
            }else{
                this.diff = 0;
                this.percent = 0;
            }
        },
    },
})
