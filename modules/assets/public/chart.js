// Report cache opt-in helper. Every rp-data call from a chart component passes
// options.use_cache = true to enable the backend cache layer. rp_force_refresh_all()
// opens a short window during which subsequent calls also pass force_refresh=true;
// the dashboard's Refresh button invokes it so all visuals on the page refetch fresh.
let _rp_force_until = 0;
function rp_force_refresh_all(ms) { _rp_force_until = Date.now() + (ms || 3000); }
function _rp_should_force() { return Date.now() < _rp_force_until; }
if (typeof globalThis !== 'undefined') { globalThis.rp_force_refresh_all = rp_force_refresh_all; }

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
                        use_cache: true,
                        force_refresh: _rp_should_force(),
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

/**
 * Cross-filter helper — dùng chung cho chart-bar / chart-line / chart-treemap / chart-table.
 * `com`: chart Vue component (dùng `this` của chart).
 * `source`: 'x' | 'seri' — data source field lấy từ config.cross_filter.source (default: 'x')
 * `field`: tên column để filter (config.cross_filter.field — BẮT BUỘC)
 * `value`: giá trị thô (string/number).
 *
 * Nếu `[field, '=', value]` đã có trong this.domains thì emit clear (value=null) = toggle off.
 */
function cross_filter_emit(com, value){
    const cfg = (com.config && com.config.cross_filter) || null;
    if (!cfg || !cfg.field || value == null || value === '') return;
    const field = cfg.field;
    const op = cfg.operator || '=';
    const existing = (com.domains || []).find(
        d => Array.isArray(d) && d[0] === field && String(d[2]) === String(value)
    );
    com.$emit('apply-filter', [field, op, existing ? null : value]);
}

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
        try {
            let res = await com.$http.post(Route.url('rp-data'), {
                report_id: config.report,
                fetchall: true,
                domains: d.concat(com.domains),
                options: {
                    dates_start: com.dates_start,
                    dates_end: com.dates_end,
                    use_cache: true,
                    force_refresh: _rp_should_force(),
                }
            });
            raw = (res && res.body && res.body.data) || [];
        } catch (err) {
            console.log('fetch_report_data failed', config.report, err);
            raw = [];
        }
        config.cached[config.report] = raw;
    }
    if (!Array.isArray(raw)) raw = [];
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
                type: config.type,
                bars: config.bars,
                points: config.points,
                lines: config.lines,
                data: []
            }
        }
        const xmode = (com.config.timeseries || com.config.timefill_unit)
            ? 'time'
            : ((com.chartopts && com.chartopts.xaxis && com.chartopts.xaxis.mode) || '');
        const fill_unit_norm = com.config.timefill_unit || (com.config.timeseries ? 'day' : null);
        let xval = xmode == 'time'
            ? (fill_unit_norm ? moment(row[config.x]).startOf(fill_unit_norm) : moment(row[config.x])).valueOf() + offset
            : row[config.x];
        series[seri_label].data.push([xval, parseFloat(row[config.y])]);
    }

    //set gia tri = 0 neu bi thieu voi time series
    let fill_unit = com.config.timefill_unit;
    if (!fill_unit && com.config.timeseries){
        fill_unit = 'day';
    }
    if (fill_unit && com.dates_start && com.dates_end){
        let series_keys = Object.keys(series);
        let start = moment(com.dates_start).startOf(fill_unit);
        let end = moment(com.dates_end);
        let now = moment();
        const ticks = [];
        let cursor = start.clone();
        while (cursor.isSameOrBefore(end) && cursor.isSameOrBefore(now)){
            ticks.push(cursor.valueOf());
            cursor.add(1, fill_unit);
        }
        for (let s of series_keys) {
            let data = series[s].data;
            for (let k of ticks) {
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
        getdata: {},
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
                        let main = "%s: <strong>" + c.toLocaleString() + "</strong>";
                        if (this.config.show_percent && this.plot){
                            const all = this.plot.getData();
                            let total = 0;
                            for (const s of all){
                                const pt = (s.data || []).find(p => p && p[0] == b);
                                if (pt) total += parseFloat(pt[1]) || 0;
                            }
                            if (total > 0){
                                main += " (" + (c / total * 100).toFixed(1) + "%)";
                            }
                        }
                        return main + "<br/> %x";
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
                let series; 
                if (this.getdata && typeof this.getdata === 'function'){
                    series = await this.getdata(this);
                }else{
                    series = await fetch_data(this);
                }
                this.plot = $.plot(this.$refs.chart, series, this.chartopts);
                this.plot.setupGrid();
                this.plot.draw();  
            } catch (error) {
                console.log(error);
            } finally{
                this.busy = false;
            }
        },
    },
})

Vue.component('chart-bar', {
    template: `<div style="position:relative"><div ref="chart"></div><div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--lg kt-spinner--brand"></span></div></div>`,
    name: 'chartBar',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: { type: Array, default: () => [] },
        title: { type: String, default: "" },
        getdata: {},
    },
    data: function () {
        return {
            busy: false,
            chart: null,
            x: this.config.timeseries || this.config.x,
            y: this.config.y,
            seri: this.config.seri,
            report: this.config.report,
        };
    },
    mounted: function () {
        this.render_chart();
    },
    beforeDestroy: function () {
        if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; }
    },
    watch: {
        dates_start: function () { this.render_chart(); },
        dates_end: function () { this.render_chart(); },
        config: function () { this.render_chart(); },
        domains: function () { this.render_chart(); },
    },
    methods: {
        async render_chart() {
            if (this.busy) return;
            this.busy = true;
            try {
                let flotSeries;
                if (this.getdata && typeof this.getdata === 'function') {
                    flotSeries = await this.getdata(this);
                } else {
                    flotSeries = await fetch_data(this);
                }
                const cfg = this.config || {};
                const show_percent = !!cfg.show_percent;
                const timefill = cfg.timefill_unit;
                const formatMap = { month: 'MM/YYYY', day: 'DD/MM', week: 'DD/MM', year: 'YYYY' };
                const catFmt = timefill && formatMap[timefill];
                let series, xaxis, tooltipX;
                if (catFmt) {
                    // time-series với timefill (month/day/week/year) → category format theo thời gian
                    series = flotSeries.map(s => ({
                        name: s.label,
                        data: (s.data || [])
                            .slice()
                            .sort((a, b) => a[0] - b[0])
                            .map(pt => ({ x: moment(pt[0]).format(catFmt), y: parseFloat(pt[1]) || 0 })),
                    }));
                    xaxis = {
                        type: 'category',
                        labels: { rotate: 0, hideOverlappingLabels: true },
                        axisBorder: { show: false },
                        axisTicks: { show: false },
                    };
                    tooltipX = { show: true };
                } else if (!cfg.timeseries) {
                    // category chart thuần — x là string (group_name, tier_name, …)
                    series = flotSeries.map(s => ({
                        name: s.label,
                        data: (s.data || []).map(pt => ({ x: String(pt[0]), y: parseFloat(pt[1]) || 0 })),
                    }));
                    const numFmt = (v) => {
                        const n = parseFloat(v);
                        if (isNaN(n)) return String(v == null ? '' : v);
                        if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(1) + 'B';
                        if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
                        if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'k';
                        return n.toLocaleString();
                    };
                    xaxis = {
                        type: 'category',
                        labels: cfg.horizontal
                            ? { formatter: numFmt }
                            : { rotate: 0, hideOverlappingLabels: true },
                        axisBorder: { show: false },
                        axisTicks: { show: false },
                    };
                    tooltipX = { show: true };
                } else {
                    // datetime chart (config.timeseries set, không có timefill)
                    series = flotSeries.map(s => ({
                        name: s.label,
                        data: (s.data || []).map(pt => ({ x: pt[0], y: parseFloat(pt[1]) || 0 })),
                    }));
                    xaxis = {
                        type: 'datetime',
                        labels: { format: 'MM/yyyy', datetimeUTC: false },
                        axisBorder: { show: false },
                        axisTicks: { show: false },
                    };
                    tooltipX = { format: 'MM/yyyy' };
                }
                const self = this;
                const xfCfg = cfg.cross_filter || null;
                const xfSource = xfCfg && xfCfg.source || 'x';
                const chartOpts = {
                    type: 'bar',
                    stacked: !!(cfg.stack || cfg.stack_percent),
                    stackType: cfg.stack_percent ? '100%' : 'normal',
                    height: cfg.height || 360,
                    toolbar: { show: false },
                    zoom: { allowMouseWheelZoom: false },
                    animations: { enabled: true, speed: 400 },
                    fontFamily: 'inherit',
                };
                if (xfCfg) {
                    chartOpts.events = {
                        dataPointSelection: function (_e, _ctx, info) {
                            const s = (info && info.w && info.w.config.series) || [];
                            const seri = s[info.seriesIndex] || {};
                            const pt = (seri.data || [])[info.dataPointIndex] || {};
                            const val = xfSource === 'seri' ? seri.name : pt.x;
                            cross_filter_emit(self, val);
                        },
                    };
                }
                const opts = {
                    chart: chartOpts,
                    plotOptions: {
                        bar: {
                            horizontal: !!cfg.horizontal,
                            columnWidth: cfg.columnWidth || '55%',
                            barHeight: cfg.barHeight || '70%',
                            borderRadius: 4,
                            borderRadiusApplication: 'end',
                            borderRadiusWhenStacked: 'last',
                            dataLabels: { position: cfg.horizontal ? 'top' : 'center' },
                        },
                    },
                    stroke: { show: true, width: 2, colors: ['transparent'] },
                    xaxis,
                    yaxis: {
                        labels: {
                            formatter: (v) => {
                                if (v == null) return '';
                                if (typeof v === 'string') return v;
                                const n = parseFloat(v);
                                if (isNaN(n)) return String(v);
                                if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(1) + 'B';
                                if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
                                if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'k';
                                return n.toLocaleString();
                            },
                        },
                    },
                    grid: { borderColor: '#f1f1f1', strokeDashArray: 3 },
                    legend: { position: 'top', horizontalAlign: 'left', offsetY: 4 },
                    tooltip: {
                        shared: true,
                        intersect: false,
                        x: tooltipX,
                        y: {
                            formatter: (v, meta) => {
                                const n = parseFloat(v) || 0;
                                if (!show_percent) return n.toLocaleString();
                                const idx = meta && meta.dataPointIndex;
                                const g = meta && meta.w && meta.w.globals;
                                let total = 0;
                                if (g && g.series && idx != null) {
                                    for (const s of g.series) total += (s[idx] || 0);
                                }
                                const pct = total > 0 ? (n / total * 100).toFixed(1) : '0.0';
                                return n.toLocaleString() + ' (' + pct + '%)';
                            },
                        },
                    },
                    dataLabels: show_percent ? {
                        enabled: true,
                        style: { fontSize: '11px', fontWeight: 600, colors: ['#fff'] },
                        formatter: (v, meta) => {
                            const n = parseFloat(v) || 0;
                            if (n <= 0) return '';
                            const idx = meta && meta.dataPointIndex;
                            const g = meta && meta.w && meta.w.globals;
                            let total = 0;
                            if (g && g.series && idx != null) {
                                for (const s of g.series) total += (s[idx] || 0);
                            }
                            if (total <= 0) return n.toLocaleString();
                            const pct = (n / total * 100).toFixed(0);
                            return n + ' (' + pct + '%)';
                        },
                    } : { enabled: false },
                    series,
                };
                if (Array.isArray(cfg.colors) && cfg.colors.length) {
                    opts.colors = cfg.colors;
                }
                if (this.chart) {
                    try { this.chart.destroy(); } catch (e) {}
                    this.chart = null;
                }
                this.chart = new ApexCharts(this.$refs.chart, opts);
                await this.chart.render();
            } catch (error) {
                console.log(error);
            } finally {
                this.busy = false;
            }
        },
    },
})

Vue.component('chart-map', {
    template: '<div><div :style="rootStyle"><div ref="chart" style="position:absolute;top:0;left:0;right:0;bottom:0"></div><div v-if="error" class="alert alert-warning" style="position:absolute;top:8px;left:8px;z-index:10">{{error}}</div></div></div>',
    name: 'chartMap',
    props: {
        config: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: { type: Array, default: () => [] },
    },
    data: function () {
        return { busy: false, map: null, mapKey: '', error: '' };
    },
    computed: {
        rootStyle(){
            const h = this.config && this.config.height;
            return h
                ? { position: 'relative', width: '100%', height: h + 'px' }
                : { position: 'relative', width: '100%', height: '100%', minHeight: '300px' };
        },
    },
    mounted: async function () {
        try {
            if (this.config && this.config.key) {
                this.mapKey = this.config.key;
            } else {
                const res = await this.$http.get('/admin/btnet-dashboards/map-key');
                this.mapKey = (res.body && res.body.key) || '';
            }
            if (!this.mapKey) { this.error = 'Chưa cấu hình Goong maptiles_key trong Settings.'; return; }
        } catch (e) {
            this.error = 'Không lấy được map key: ' + (e.message || e);
            return;
        }
        if (typeof goongjs === 'undefined') {
            this.error = 'Thiếu thư viện goongjs — kiểm tra dashboard.pug script.';
            return;
        }
        await this.render_map();
    },
    watch: {
        dates_start: function () { this.render_map(); },
        dates_end: function () { this.render_map(); },
        config: function () { this.render_map(); },
        domains: function () { this.render_map(); },
    },
    beforeDestroy: function () {
        if (this.map) { try { this.map.remove(); } catch (e) {} this.map = null; }
    },
    methods: {
        async render_map() {
            if (this.busy || !this.mapKey || typeof goongjs === 'undefined') return;
            this.busy = true;
            try {
                const dataCfg = (this.config.data && this.config.data[0]) || {};
                const d = Array.isArray(dataCfg.domains) ? dataCfg.domains : [];
                const raw = await this.$http.post(Route.url('rp-data'), {
                    report_id: dataCfg.report,
                    fetchall: true,
                    domains: d.concat(this.domains),
                    options: { dates_start: this.dates_start, dates_end: this.dates_end, use_cache: true, force_refresh: _rp_should_force() },
                });
                const rows = (raw.body && raw.body.data) || [];
                const features = rows
                    .filter(r => r.lat && r.lng)
                    .map(r => ({
                        type: 'Feature',
                        geometry: { type: 'Point', coordinates: [parseFloat(r.lng), parseFloat(r.lat)] },
                        properties: {
                            customer: r.customer,
                            name: r.customer_name || '',
                            group: r.group_name || '',
                            province: r.province || '',
                        },
                    }));
                const geojson = { type: 'FeatureCollection', features };
                if (!this.map) {
                    goongjs.accessToken = this.mapKey;
                    this.map = new goongjs.Map({
                        container: this.$refs.chart,
                        style: 'https://tiles.goong.io/assets/goong_map_web.json',
                        center: [105.85, 16.0],
                        zoom: 5,
                    });
                    const self = this;
                    await new Promise(resolve => self.map.on('load', resolve));
                    self.map.addSource('members', { type: 'geojson', data: geojson });
                    self.map.addLayer({
                        id: 'members-heat',
                        type: 'heatmap',
                        source: 'members',
                        paint: {
                            'heatmap-weight': 1,
                            'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 0.6, 12, 3],
                            'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 15, 12, 40],
                            'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
                                0, 'rgba(33,102,172,0)',
                                0.2, 'rgb(103,169,207)',
                                0.4, 'rgb(209,229,240)',
                                0.6, 'rgb(253,219,199)',
                                0.8, 'rgb(239,138,98)',
                                1, 'rgb(178,24,43)'],
                            'heatmap-opacity': 0.75,
                        },
                    });
                    self.map.addLayer({
                        id: 'members-point',
                        type: 'circle',
                        source: 'members',
                        minzoom: 10,
                        paint: {
                            'circle-radius': 5,
                            'circle-color': '#b2182b',
                            'circle-stroke-width': 1,
                            'circle-stroke-color': '#fff',
                        },
                    });
                    self.map.on('click', 'members-point', function (e) {
                        const f = e.features && e.features[0];
                        if (!f) return;
                        const p = f.properties || {};
                        const html = '<b>' + (p.name || '') + '</b><br/>' +
                            (p.group ? 'Nhóm: ' + p.group + '<br/>' : '') +
                            (p.province ? 'Tỉnh: ' + p.province : '');
                        new goongjs.Popup({ offset: 12 }).setLngLat(e.lngLat).setHTML(html).addTo(self.map);
                    });
                    self.map.on('mouseenter', 'members-point', () => { self.map.getCanvas().style.cursor = 'pointer'; });
                    self.map.on('mouseleave', 'members-point', () => { self.map.getCanvas().style.cursor = ''; });
                    self.fit_to_features(features);
                } else {
                    const src = this.map.getSource('members');
                    if (src) src.setData(geojson);
                    this.fit_to_features(features);
                }
                this.$nextTick(() => { try { this.map && this.map.resize(); } catch(e){} });
            } catch (e) {
                this.error = 'Lỗi render map: ' + (e.message || e);
            } finally {
                this.busy = false;
            }
        },
        fit_to_features(features){
            if (!this.map || !Array.isArray(features) || features.length === 0) return;
            if (features.length === 1){
                const c = features[0].geometry.coordinates;
                this.map.easeTo({ center: c, zoom: 12 });
                return;
            }
            const bounds = new goongjs.LngLatBounds();
            for (const f of features){
                const c = f.geometry && f.geometry.coordinates;
                if (Array.isArray(c) && c.length >= 2) bounds.extend(c);
            }
            if (!bounds.isEmpty()){
                this.map.fitBounds(bounds, { padding: 40, maxZoom: 12, duration: 500 });
            }
        },
    },
})

Vue.component('chart-kpi', {
    template: `
<div class="chart-kpi-card" style="position:relative">
    <div class="chart-kpi-icon">
        <i :class="iconClass"></i>
    </div>
    <div class="chart-kpi-body">
        <div class="chart-kpi-value">{{format_label(current)}}</div>
        <div class="chart-kpi-subtext" v-if="subtextValue">{{subtextValue}}</div>
        <div class="chart-kpi-label">{{title}}</div>
        <div class="chart-kpi-growth" v-if="showGrowth">
            <span class="chart-kpi-pct chart-kpi-pct--up" v-if="diff > 0">+{{percent}}%</span>
            <span class="chart-kpi-pct chart-kpi-pct--down" v-if="diff < 0">{{percent}}%</span>
        </div>
    </div>
    <div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--brand"></span></div>
</div>`,
    name: 'chartKpi',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: { type: Array, default: [] },
        title: { type: String, default: '' },
    },
    data: function () {
        // config = w.options = {
        //   data: [{report, y, growth}], icon,
        //   subtext: string | {report, y, format, digits, prefix, suffix, template}
        //                   | {numerator:{report,y}, denominator:{report,y}, multiplier, format, digits, prefix, suffix, template}
        // }
        const src = (this.config.data && this.config.data[0]) || {};
        const sub = this.config.subtext || null;
        return {
            busy: false,
            report: src.report,
            y: src.y,
            showGrowth: src.growth !== false,
            current: 0,
            prev: null,
            diff: 0,
            percent: 0,
            subtextConf: sub,
            subtextRaw: null,
        };
    },
    computed: {
        iconClass: function () {
            const base = this.config.icon || 'flaticon-diamond';
            return base + ' chart-kpi-icon__i';
        },
        subtextValue: function () {
            const conf = this.subtextConf;
            if (!conf) return '';
            if (typeof conf === 'string') return conf;
            const n = this.subtextRaw;
            if (n === null || n === undefined || Number.isNaN(n)) return '';
            const fmt = conf.format || 'short';
            let s;
            if (fmt === 'percent')      s = $fn.round(n, conf.digits != null ? conf.digits : 0) + '%';
            else if (fmt === 'decimal') s = $fn.round(n, conf.digits != null ? conf.digits : 2);
            else if (fmt === 'number')  s = $fn.round(n, 0);
            else                        s = this.format_label(n);
            if (conf.template) return conf.template.replace('{value}', s);
            return (conf.prefix || '') + s + (conf.suffix || '');
        },
    },
    mounted: function () {
        this.load_data();
    },
    watch: {
        dates_start: function () { this.load_data(); },
        dates_end:   function () { this.load_data(); },
        config:      function () { this.load_data(); },
        domains:     function () { this.load_data(); },
    },
    methods: {
        load_report_data(reportId, from, to, cache) {
            const key = reportId + '|' + moment(from).valueOf() + '|' + moment(to).valueOf();
            if (cache && cache[key]) return cache[key];
            const d = Array.isArray(this.config.domains) ? this.config.domains : [];
            const domains = d.concat(this.domains);
            const p = this.$http.post(Route.url('rp-data'), {
                report_id: reportId,
                fetchall: true,
                domains,
                options: { dates_start: from, dates_end: to, use_cache: true, force_refresh: _rp_should_force() },
            }).then(res => res.body.data[0]);
            if (cache) cache[key] = p;
            return p;
        },
        format_label(n) {
            const steps = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
            for (const step of steps) {
                if (n >= step[0]) return $fn.round(n / step[0], 1) + step[1];
            }
            return $fn.round(n, 0);
        },
        async load_data() {
            if (this.busy) return;
            this.busy = true;
            // Dedupe theo (report + from + to) trong cùng load cycle — tránh fetch trùng
            // khi subtext dùng chung report với data chính hoặc với nhau.
            const cache = {};
            const curr = await this.load_report_data(this.report, this.dates_start, this.dates_end, cache);
            this.current = curr ? curr[this.y] : 0;
            if (this.showGrowth) {
                const start = moment(this.dates_start).valueOf();
                const end   = moment(this.dates_end).valueOf();
                const prev  = await this.load_report_data(
                    this.report,
                    moment(start - 1 - (end - start)),
                    moment(start - 1),
                    cache
                );
                this.prev = prev ? prev[this.y] : 0;
            }
            const conf = this.subtextConf;
            if (conf && typeof conf === 'object') {
                if (conf.numerator && conf.denominator) {
                    const [numRow, denRow] = await Promise.all([
                        this.load_report_data(conf.numerator.report || this.report, this.dates_start, this.dates_end, cache),
                        this.load_report_data(conf.denominator.report || this.report, this.dates_start, this.dates_end, cache),
                    ]);
                    const num = numRow ? Number(numRow[conf.numerator.y]) || 0 : 0;
                    const den = denRow ? Number(denRow[conf.denominator.y]) || 0 : 0;
                    const mult = conf.multiplier != null ? conf.multiplier : 1;
                    this.subtextRaw = den > 0 ? (num / den) * mult : null;
                } else if (conf.y) {
                    const reportId = conf.report || this.report;
                    const row = await this.load_report_data(reportId, this.dates_start, this.dates_end, cache);
                    this.subtextRaw = row ? row[conf.y] : null;
                }
            }
            this.busy = false;
            if (this.prev > 0) {
                this.diff    = this.current - this.prev;
                this.percent = $fn.round(this.diff * 100 / this.prev, 2);
            } else {
                this.diff = 0; this.percent = 0;
            }
        },
    },
})

Vue.component('chart-number', {
    template: `<div class="text-center" style="position:relative"><h3 class="display-1">{{format_label(current)}}</h3><h3 class="kt-font-success" v-if="diff > 0">+{{percent}}%</h3><h3 class="kt-font-danger" v-if="diff < 0">{{percent}}%</h3><div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--brand"></span></div></div>`,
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
        const src = (this.config.data && this.config.data[0]) || this.config;
        return {
            busy: false,
            plot: null,
            report: src.report,
            y: src.y,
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
                    use_cache: true,
                    force_refresh: _rp_should_force(),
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
                [1e3, "K"],
            ];
            for (let step of steps) {
                if (n >= step[0]) {
                    return $fn.round(n / step[0], 1) + step[1];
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

Vue.component('chart-line', {
    template: `<div style="position:relative"><div ref="chart"></div><div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--lg kt-spinner--brand"></span></div></div>`,
    name: 'chartLine',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: { type: Array, default: () => [] },
        title: { type: String, default: '' },
        getdata: {},
    },
    data: function () {
        return {
            busy: false,
            chart: null,
            x: this.config.timeseries || this.config.x,
            y: this.config.y,
            seri: this.config.seri,
            report: this.config.report,
        };
    },
    mounted: function () { this.render_chart(); },
    beforeDestroy: function () {
        if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; }
    },
    watch: {
        dates_start: function () { this.render_chart(); },
        dates_end: function () { this.render_chart(); },
        config: function () { this.render_chart(); },
        domains: function () { this.render_chart(); },
    },
    methods: {
        async render_chart() {
            if (this.busy) return;
            this.busy = true;
            try {
                const flotSeries = (this.getdata && typeof this.getdata === 'function')
                    ? await this.getdata(this)
                    : await fetch_data(this);
                const cfg = this.config || {};
                const timefill = cfg.timefill_unit;
                const formatMap = { month: 'MM/YYYY', day: 'DD/MM', week: 'DD/MM', year: 'YYYY' };
                const catFmt = timefill && formatMap[timefill];
                let series, xaxis;
                if (catFmt) {
                    series = flotSeries.map(s => ({
                        name: s.label,
                        data: (s.data || []).slice().sort((a, b) => a[0] - b[0])
                            .map(pt => ({ x: moment(pt[0]).format(catFmt), y: parseFloat(pt[1]) || 0 })),
                    }));
                    xaxis = { type: 'category', labels: { rotate: 0, hideOverlappingLabels: true } };
                } else if (!cfg.timeseries) {
                    series = flotSeries.map(s => ({
                        name: s.label,
                        data: (s.data || []).map(pt => ({ x: String(pt[0]), y: parseFloat(pt[1]) || 0 })),
                    }));
                    xaxis = { type: 'category', labels: { rotate: 0, hideOverlappingLabels: true } };
                } else {
                    series = flotSeries.map(s => ({
                        name: s.label,
                        data: (s.data || []).map(pt => ({ x: pt[0], y: parseFloat(pt[1]) || 0 })),
                    }));
                    xaxis = { type: 'datetime', labels: { format: 'MM/yyyy' } };
                }
                const self = this;
                const xfCfg = cfg.cross_filter || null;
                const xfSource = xfCfg && xfCfg.source || 'x';
                const isArea = !!cfg.area;
                const chartOpts = {
                    type: isArea ? 'area' : 'line',
                    stacked: !!cfg.stack,
                    height: cfg.height || 360,
                    toolbar: { show: false },
                    zoom: { allowMouseWheelZoom: false },
                    animations: { enabled: true, speed: 400 },
                    fontFamily: 'inherit',
                };
                if (xfCfg) {
                    chartOpts.events = {
                        markerClick: function (_e, _ctx, info) {
                            const s = (info && info.w && info.w.config.series) || [];
                            const seri = s[info.seriesIndex] || {};
                            const pt = (seri.data || [])[info.dataPointIndex] || {};
                            const val = xfSource === 'seri' ? seri.name : pt.x;
                            cross_filter_emit(self, val);
                        },
                    };
                }
                const opts = {
                    chart: chartOpts,
                    stroke: { curve: cfg.curve || 'smooth', width: 2 },
                    markers: { size: isArea ? 0 : 4, strokeWidth: 2, hover: { size: 6 } },
                    xaxis,
                    yaxis: {
                        labels: {
                            formatter: (v) => {
                                if (v == null) return '';
                                const n = parseFloat(v);
                                if (cfg.percent) return n.toFixed(2);
                                if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(1) + 'B';
                                if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
                                if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'k';
                                return n.toLocaleString();
                            },
                        },
                    },
                    grid: { borderColor: '#f1f1f1', strokeDashArray: 3 },
                    legend: { position: 'top', horizontalAlign: 'left', offsetY: 4 },
                    tooltip: {
                        shared: true, intersect: false,
                        y: { formatter: (v) => (parseFloat(v) || 0).toLocaleString() },
                    },
                    series,
                };
                if (isArea) {
                    opts.fill = { type: 'gradient', gradient: { shadeIntensity: 0.5, opacityFrom: 0.55, opacityTo: 0.15 } };
                }
                if (Array.isArray(cfg.colors) && cfg.colors.length) opts.colors = cfg.colors;
                if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; }
                this.chart = new ApexCharts(this.$refs.chart, opts);
                await this.chart.render();
            } catch (error) {
                console.log(error);
            } finally {
                this.busy = false;
            }
        },
    },
})

Vue.component('chart-combo', {
    template: `<div style="position:relative"><div ref="chart"></div><div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--lg kt-spinner--brand"></span></div></div>`,
    name: 'chartCombo',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: { type: Array, default: () => [] },
        title: { type: String, default: '' },
        getdata: {},
    },
    data: function () {
        return {
            busy: false,
            chart: null,
            x: this.config.timeseries || this.config.x,
            y: this.config.y,
            seri: this.config.seri,
            report: this.config.report,
        };
    },
    mounted: function () { this.render_chart(); },
    beforeDestroy: function () {
        if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; }
    },
    watch: {
        dates_start: function () { this.render_chart(); },
        dates_end: function () { this.render_chart(); },
        config: function () { this.render_chart(); },
        domains: function () { this.render_chart(); },
    },
    methods: {
        async render_chart() {
            if (this.busy) return;
            this.busy = true;
            try {
                const flotSeries = (this.getdata && typeof this.getdata === 'function')
                    ? await this.getdata(this)
                    : await fetch_data(this);
                const cfg = this.config || {};
                const timefill = cfg.timefill_unit;
                const formatMap = { month: 'MM/YYYY', day: 'DD/MM', week: 'DD/MM', year: 'YYYY' };
                const catFmt = timefill && formatMap[timefill];
                const toXY = (pts) => (pts || []).slice().sort((a, b) => a[0] - b[0]).map(pt => ({
                    x: catFmt ? moment(pt[0]).format(catFmt) : (cfg.timeseries ? pt[0] : String(pt[0])),
                    y: parseFloat(pt[1]) || 0,
                }));
                const series = flotSeries.map(s => ({
                    name: s.label,
                    type: s.type || 'column',
                    data: toXY(s.data),
                }));
                const xaxis = (catFmt || !cfg.timeseries)
                    ? { type: 'category', labels: { rotate: 0, hideOverlappingLabels: true } }
                    : { type: 'datetime', labels: { format: 'MM/yyyy' } };
                const hasLine = series.some(s => s.type === 'line');
                const hasBar = series.some(s => s.type === 'bar' || s.type === 'column');
                const chartType = hasLine && hasBar ? 'line' : (hasBar ? 'bar' : 'line');
                const chartOpts = {
                    type: chartType,
                    stacked: !!cfg.stack,
                    height: cfg.height || 360,
                    toolbar: { show: false },
                    zoom: { allowMouseWheelZoom: false },
                    animations: { enabled: true, speed: 400 },
                    fontFamily: 'inherit',
                };
                const money = (v) => {
                    const n = parseFloat(v);
                    if (isNaN(n)) return '';
                    if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + 'B';
                    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
                    if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'k';
                    return n.toLocaleString();
                };
                const pctFmt = (v) => {
                    const n = parseFloat(v);
                    return isNaN(n) ? '' : n.toFixed(0) + '%';
                };
                // Columns share 1 trục (money) để bar cùng tỉ lệ; line series lấy trục
                // đối diện scale 0-100%. `seriesName` array route nhiều series vào cùng
                // 1 yaxis — tránh per-series auto-scale gây bar nhìn lệch (785 với max
                // ~870 trông gần bằng 1700 với max ~1700).
                const columnNames = series.filter(s => s.type !== 'line').map(s => s.name);
                const lineNames   = series.filter(s => s.type === 'line').map(s => s.name);
                const yaxes = [];
                if (columnNames.length) {
                    yaxes.push({
                        seriesName: columnNames,
                        labels: { formatter: money },
                        min: 0,
                    });
                }
                if (lineNames.length) {
                    // cfg.line_axis override: { unit: 'percent'|'decimal', min, max, digits }
                    // Default: detect — nếu max giá trị line > 1.5 → decimal auto scale,
                    // ngược lại (ratio 0-1) → percent. 'percent' fixed 0-100.
                    const lineAxis = cfg.line_axis || {};
                    const lineVals = series.filter(s => s.type === 'line')
                        .flatMap(s => s.data.map(d => d.y));
                    const lineMax = lineVals.length ? Math.max.apply(null, lineVals) : 0;
                    const unit = lineAxis.unit || (lineMax > 1.5 && lineMax <= 100 ? 'percent' : (lineMax > 100 ? 'decimal' : 'percent'));
                    const digits = lineAxis.digits != null ? lineAxis.digits : 1;
                    const decimalFmt = (v) => {
                        const n = parseFloat(v);
                        return isNaN(n) ? '' : n.toFixed(digits);
                    };
                    yaxes.push({
                        seriesName: lineNames,
                        opposite: true,
                        labels: { formatter: unit === 'percent' ? pctFmt : decimalFmt },
                        title: { text: lineAxis.title || (unit === 'percent' ? '%' : '') },
                        min: lineAxis.min != null ? lineAxis.min : 0,
                        max: lineAxis.max != null ? lineAxis.max : (unit === 'percent' ? 100 : undefined),
                    });
                }
                const opts = {
                    chart: chartOpts,
                    series,
                    plotOptions: {
                        bar: {
                            columnWidth: cfg.columnWidth || '55%',
                            borderRadius: 4,
                            borderRadiusApplication: 'end',
                            dataLabels: { position: 'top' },
                        },
                    },
                    stroke: { width: series.map(s => s.type === 'line' ? 3 : 0), curve: cfg.curve || 'smooth' },
                    markers: { size: series.map(s => s.type === 'line' ? 5 : 0), strokeWidth: 2 },
                    xaxis,
                    yaxis: yaxes,
                    grid: { borderColor: '#f1f1f1', strokeDashArray: 3 },
                    legend: { position: 'top', horizontalAlign: 'left', offsetY: 4 },
                    dataLabels: {
                        enabled: true,
                        enabledOnSeries: series.map((s, i) => s.type === 'bar' || s.type === 'column' ? i : -1).filter(i => i >= 0),
                        formatter: (v) => money(v),
                        style: { fontSize: '11px', fontWeight: 600 },
                        offsetY: -18,
                        background: { enabled: false },
                    },
                    tooltip: {
                        shared: true, intersect: false,
                        y: {
                            formatter: (v, meta) => {
                                const s = series[meta && meta.seriesIndex];
                                if (s && s.type === 'line') {
                                    const unit = (cfg.line_axis && cfg.line_axis.unit) || null;
                                    const digits = cfg.line_axis && cfg.line_axis.digits != null ? cfg.line_axis.digits : 1;
                                    if (unit === 'decimal') return (parseFloat(v) || 0).toFixed(digits);
                                    if (unit === 'percent') return pctFmt(v);
                                    // auto: same heuristic as yaxis
                                    const lineMax = series.filter(s2 => s2.type === 'line')
                                        .flatMap(s2 => s2.data.map(d => d.y)).reduce((a, b) => Math.max(a, b), 0);
                                    return (lineMax > 1.5 && lineMax <= 100) ? pctFmt(v) : (parseFloat(v) || 0).toFixed(digits);
                                }
                                return money(v);
                            },
                        },
                    },
                };
                if (Array.isArray(cfg.colors) && cfg.colors.length) opts.colors = cfg.colors;
                if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; }
                this.chart = new ApexCharts(this.$refs.chart, opts);
                await this.chart.render();
            } catch (error) {
                console.log(error);
            } finally {
                this.busy = false;
            }
        },
    },
})

function hexToRgba(hex, alpha) {
    const h = hex.replace('#', '');
    const v = h.length === 3
        ? h.split('').map(c => c + c).join('')
        : h;
    const r = parseInt(v.slice(0, 2), 16);
    const g = parseInt(v.slice(2, 4), 16);
    const b = parseInt(v.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
}

Vue.component('chart-table', {
    template: `
<div style="position:relative; width:100%; display:flex; flex-direction:column" :style="outer_style">
    <div v-if="config.searchable || can_export" style="padding:4px 8px 8px; background:inherit; flex:0 0 auto; display:flex; gap:8px; align-items:center">
        <input v-if="config.searchable" type="text" class="form-control form-control-sm"
            v-model="search_text"
            :placeholder="config.search_placeholder || '🔍 Tìm...'"
            style="flex:1 1 auto; max-width:100%" />
        <button v-if="can_export" class="btn btn-sm btn-label-success btn-bold"
            :disabled="busy || exporting || !displayed_rows.length"
            @click="export_excel"
            style="flex:0 0 auto; white-space:nowrap">
            <i class="flaticon2-download-symbol"></i> {{exporting ? 'Đang xuất...' : 'Xuất Excel'}}
        </button>
    </div>
    <div style="flex:1 1 auto; overflow:auto; min-height:0">
        <table class="table table-sm table-hover" style="font-size:0.85rem; margin:0">
            <thead style="position:sticky; top:0; background:#f7f8fa; z-index:2; box-shadow:0 1px 0 #e5e7eb">
                <tr>
                    <th v-for="c in columns" :key="c.key"
                        :class="['text-' + (c.align || 'left')]"
                        :style="c.width ? {width: c.width, background:'#f7f8fa'} : {background:'#f7f8fa'}">{{c.label}}</th>
                </tr>
            </thead>
            <tbody>
                <tr v-for="(row, i) in paged_rows" :key="i"
                    :class="{'chart-table-row-active': is_row_active(row)}"
                    :style="config.cross_filter ? {cursor:'pointer'} : {}"
                    @click="row_click(row)">
                    <td v-for="c in columns" :key="c.key" :class="['text-' + (c.align || 'left')]" :style="cell_style(row, c)">
                        <span v-html="render(row, c, i)"></span>
                    </td>
                </tr>
                <tr v-if="paged_rows.length === 0 && !busy">
                    <td :colspan="columns.length" class="text-center text-muted" style="padding:16px">Không có dữ liệu</td>
                </tr>
            </tbody>
        </table>
    </div>
    <div v-if="page_size > 0 && total_pages > 1"
        style="flex:0 0 auto; display:flex; align-items:center; justify-content:space-between; padding:6px 8px; border-top:1px solid #eee; font-size:0.8rem">
        <span class="text-muted">{{range_label}}</span>
        <div>
            <button class="btn btn-sm btn-secondary" :disabled="page <= 1" @click="page = 1">«</button>
            <button class="btn btn-sm btn-secondary" :disabled="page <= 1" @click="page--">‹</button>
            <span style="padding:0 8px">{{page}} / {{total_pages}}</span>
            <button class="btn btn-sm btn-secondary" :disabled="page >= total_pages" @click="page++">›</button>
            <button class="btn btn-sm btn-secondary" :disabled="page >= total_pages" @click="page = total_pages">»</button>
        </div>
    </div>
    <div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--brand"></span></div>
</div>`,
    name: 'chartTable',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: { type: Array, default: () => [] },
        title: { type: String, default: '' },
    },
    data: function () {
        const src = (this.config.data && this.config.data[0]) || this.config;
        return {
            busy: false,
            report: src.report,
            columns: this.config.columns || [],
            rows: [],
            search_text: '',
            page: 1,
            exporting: false,
        };
    },
    computed: {
        //Mọi visual dạng bảng đều có nút xuất Excel, không cần khai báo cờ trong từng seed.
        //Chỉ ẩn khi visual set exportable: false tường minh (bảng pivot/ma trận nhỏ chẳng hạn).
        can_export: function () {
            return this.config.exportable !== false;
        },
        //Tên file tải về: ưu tiên export_filename của visual, không có thì lấy tên visual
        //(dashboard.pug truyền :title="w.name"). Server khử ký tự không an toàn.
        export_base: function () {
            return this.config.export_filename || this.title || 'export';
        },
        outer_style: function () {
            const h = this.config.height;
            if (!h) return { maxHeight: '500px' };
            return { height: (typeof h === 'number' ? h + 'px' : h) };
        },
        page_size: function () {
            const n = Number(this.config.page_size);
            return isNaN(n) || n < 0 ? 0 : n;
        },
        displayed_rows: function () {
            const q = (this.search_text || '').trim().toLowerCase();
            if (!q) return this.rows;
            const fields = (this.config.search_fields && this.config.search_fields.length)
                ? this.config.search_fields
                : this.columns.map(c => c.key);
            return this.rows.filter(r => fields.some(f => {
                const v = r[f];
                return v != null && String(v).toLowerCase().indexOf(q) !== -1;
            }));
        },
        total_pages: function () {
            if (!this.page_size) return 1;
            return Math.max(1, Math.ceil(this.displayed_rows.length / this.page_size));
        },
        paged_rows: function () {
            if (!this.page_size) return this.displayed_rows;
            const start = (this.page - 1) * this.page_size;
            return this.displayed_rows.slice(start, start + this.page_size);
        },
        range_label: function () {
            if (!this.page_size) return this.displayed_rows.length + ' dòng';
            const total = this.displayed_rows.length;
            if (total === 0) return '0 dòng';
            const start = (this.page - 1) * this.page_size + 1;
            const end = Math.min(start + this.page_size - 1, total);
            return start + '–' + end + ' / ' + total + ' dòng';
        },
    },
    mounted: function () { this.load_data(); },
    watch: {
        dates_start: function () { this.load_data(); },
        dates_end: function () { this.load_data(); },
        config: function () { this.load_data(); },
        domains: function () { this.load_data(); },
        search_text: function () { this.page = 1; },
    },
    methods: {
        fmt(val, format) {
            if (val == null) return '';
            if (format === 'date') {
                try { return moment(val).format('DD/MM/YYYY'); } catch (e) { return val; }
            }
            if (format === 'datetime') {
                try { return moment(val).format('DD/MM/YYYY HH:mm'); } catch (e) { return val; }
            }
            const n = parseFloat(val);
            if (format === 'short') {
                if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + 'B';
                if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
                if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'K';
                return isNaN(n) ? val : n.toLocaleString();
            }
            if (format === 'number') return isNaN(n) ? val : n.toLocaleString();
            if (format === 'percent') return isNaN(n) ? val : n.toFixed(2) + '%';
            if (format === 'decimal1') return isNaN(n) ? val : n.toFixed(1);
            return val;
        },
        render(row, col, i) {
            if (col.key === '$index') return String(i + 1);
            const v = row[col.key];
            return this.fmt(v, col.format);
        },
        // Heatmap cell style. config.heatmap = {
        //   value_key: 'cnt',                  // required — cột chứa giá trị numeric (nếu khác với cell key)
        //   row_key: 'prev_segment_order',     // tuỳ chọn — để tính direction (upgraded/retained/downgraded)
        //   col_key_map: { vip: 1, ... },      // tuỳ chọn — map cell key → order để so với row_key
        //   skip: ['prev_segment_name',...],   // cột không nhuộm màu
        //   scope: 'group'|'column',           // default 'group' — chuẩn hoá intensity theo full table
        //   palettes: { upgraded: '#10b981', retained: '#3b82f6', downgraded: '#ef4444', neutral: '#9ca3af' },
        //   skip_total_row: 'is_total',        // row có field này truthy → không nhuộm
        // }
        cell_style(row, col) {
            const hm = (this.config && this.config.heatmap) || null;
            if (!hm) return {};
            if (hm.skip && hm.skip.indexOf(col.key) >= 0) return {};
            if (hm.skip_total_row && row[hm.skip_total_row]) return {};
            const v = Number(row[col.key]);
            if (!isFinite(v) || v <= 0) return {};
            // Tính max trong scope (toàn bảng, trừ total row và cột skip) để normalize intensity
            if (this._hm_max == null) {
                let max = 0;
                for (const r of this.paged_rows) {
                    if (hm.skip_total_row && r[hm.skip_total_row]) continue;
                    for (const c of this.columns) {
                        if (hm.skip && hm.skip.indexOf(c.key) >= 0) continue;
                        const x = Number(r[c.key]);
                        if (isFinite(x) && x > max) max = x;
                    }
                }
                this._hm_max = max || 1;
            }
            // Xác định direction khi có row_key + col_key_map
            const palettes = Object.assign({
                upgraded: '#22c55e', retained: '#3b82f6', downgraded: '#ef4444', neutral: '#6b7280',
            }, hm.palettes || {});
            let hex = palettes.neutral;
            if (hm.row_key && hm.col_key_map) {
                // Lấy "order" cho row + col. Nếu có segment_order_map → lookup text → int.
                const rawRow = row[hm.row_key];
                const rawCol = hm.col_key_map[col.key];
                const orderMap = hm.segment_order_map || null;
                const rOrder = orderMap ? Number(orderMap[rawRow]) : Number(rawRow);
                const cOrder = orderMap ? Number(orderMap[rawCol]) : Number(rawCol);
                if (isFinite(rOrder) && isFinite(cOrder)) {
                    if (cOrder < rOrder)        hex = palettes.upgraded;
                    else if (cOrder === rOrder) hex = palettes.retained;
                    else                        hex = palettes.downgraded;
                }
            }
            // Alpha 0.15 → 0.9 theo intensity
            const ratio = Math.min(v / this._hm_max, 1);
            const alpha = 0.15 + ratio * 0.75;
            const rgba = hexToRgba(hex, alpha);
            return { backgroundColor: rgba, fontWeight: v > 0 ? 600 : 400, color: ratio > 0.6 ? '#fff' : '#1a1a2e' };
        },
        row_click(row) {
            const xf = this.config && this.config.cross_filter;
            if (!xf || !xf.field) return;
            const key = xf.row_key || xf.field;
            cross_filter_emit(this, row[key]);
        },
        is_row_active(row) {
            const xf = this.config && this.config.cross_filter;
            if (!xf || !xf.field) return false;
            const key = xf.row_key || xf.field;
            const v = row[key];
            return (this.domains || []).some(
                d => Array.isArray(d) && d[0] === xf.field && String(d[2]) === String(v)
            );
        },
        async load_data() {
            if (this.busy) return;
            this.busy = true;
            try {
                const src = (this.config.data && this.config.data[0]) || this.config;
                const d = Array.isArray(src.domains) ? src.domains : [];
                const res = await this.$http.post(Route.url('rp-data'), {
                    report_id: src.report,
                    fetchall: true,
                    domains: d.concat(this.domains),
                    options: { dates_start: this.dates_start, dates_end: this.dates_end, use_cache: true, force_refresh: _rp_should_force() },
                });
                this.rows = (res.body && res.body.data) || [];
                this._hm_max = null; // invalidate heatmap max cache
            } catch (e) { console.log(e); }
            this.busy = false;
        },
        // Xuất .xlsx qua endpoint rp-export-table (server dựng workbook bằng aspose — đúng
        // convention export của hệ thống, client không cần thêm thư viện excel nào).
        // Gửi đúng displayed_rows: user lọc bằng ô tìm kiếm thì file phải khớp cái đang nhìn thấy.
        // Cột đặt tên vị trí c0..cN để key gốc có dấu chấm (parseValue ở excel-worker hiểu là
        // đường dẫn lồng nhau) hay '$index' không làm lệch dữ liệu.
        export_excel() {
            if (this.exporting) return;
            const rows = this.displayed_rows || [];
            if (!rows.length) return;
            const cols = this.columns || [];
            const notify = (msg) => {
                if (typeof toastr !== 'undefined') toastr.error(msg);
                else alert(msg);
            };
            if (rows.length > 20000) {
                return notify('Số dòng (' + rows.length + ') vượt giới hạn 20000. Hãy thu hẹp khoảng ngày hoặc bộ lọc rồi xuất lại.');
            }
            // Giữ nguyên quy tắc của bản CSV: ngày format theo cột, số để nguyên kiểu số cho
            // Excel tính tổng được.
            const cellValue = (row, col, i) => {
                if (col.key === '$index') return i + 1;
                const v = row[col.key];
                if (v == null) return '';
                if (col.format === 'date') {
                    try { return moment(v).format('DD/MM/YYYY'); } catch (e) { return v; }
                }
                if (col.format === 'datetime') {
                    try { return moment(v).format('DD/MM/YYYY HH:mm'); } catch (e) { return v; }
                }
                return typeof v === 'object' ? String(v) : v;
            };
            const payload = {
                filename: this.export_base,
                columns: cols.map((c, j) => ({ col: 'c' + j, label: c.label || c.key })),
                rows: rows.map((r, i) => {
                    const o = {};
                    cols.forEach((c, j) => { o['c' + j] = cellValue(r, c, i); });
                    return o;
                }),
            };
            //Tên visual có thể chứa '/' hoặc ':' (ví dụ "R/F Score") -> hỏng tên file khi lưu.
            const fname = String(this.export_base).replace(/[\\/:*?"<>|]+/g, '-').trim()
                + '_' + moment().format('YYYYMMDD_HHmm') + '.xlsx';
            this.exporting = true;
            this.$http.post(Route.url('rp-export-table'), payload, { responseType: 'blob' }).then((res) => {
                this.exporting = false;
                const url = window.URL.createObjectURL(res.body);
                const link = document.createElement('a');
                link.href = url;
                link.download = fname;
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                window.URL.revokeObjectURL(url);
            }, (res) => {
                this.exporting = false;
                // responseType blob → thân lỗi cũng là Blob, phải đọc text mới lấy được message.
                const body = res && res.body;
                if (body && typeof body.text === 'function') {
                    body.text().then((t) => {
                        let msg = '';
                        try { msg = (JSON.parse(t) || {}).message; } catch (e) { msg = ''; }
                        notify(msg || 'Lỗi xuất file Excel');
                    }, () => notify('Lỗi xuất file Excel'));
                } else {
                    notify((body && body.message) || 'Lỗi xuất file Excel');
                }
            });
        },
    },
})

Vue.component('chart-treemap', {
    template: `<div style="position:relative"><div ref="chart"></div><div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--lg kt-spinner--brand"></span></div></div>`,
    name: 'chartTreemap',
    props: {
        config: { type: Object },
        options: { type: Object },
        dates_start: {},
        dates_end: {},
        dates: {},
        domains: { type: Array, default: () => [] },
        title: { type: String, default: '' },
    },
    data: function () {
        const src = (this.config.data && this.config.data[0]) || this.config;
        return {
            busy: false,
            chart: null,
            report: src.report,
            x: src.x || 'name',
            y: src.y || 'value',
        };
    },
    mounted: function () { this.render_chart(); },
    beforeDestroy: function () {
        if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; }
    },
    watch: {
        dates_start: function () { this.render_chart(); },
        dates_end: function () { this.render_chart(); },
        config: function () { this.render_chart(); },
        domains: function () { this.render_chart(); },
    },
    methods: {
        format_value(n) {
            const v = Number(n) || 0;
            if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
            if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
            if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
            return v.toFixed(0);
        },
        async render_chart() {
            if (this.busy) return;
            this.busy = true;
            try {
                const src = (this.config.data && this.config.data[0]) || this.config;
                const d = Array.isArray(src.domains) ? src.domains : [];
                const res = await this.$http.post(Route.url('rp-data'), {
                    report_id: src.report,
                    fetchall: true,
                    domains: d.concat(this.domains),
                    options: { dates_start: this.dates_start, dates_end: this.dates_end, use_cache: true, force_refresh: _rp_should_force() },
                });
                const rows = (res.body && res.body.data) || [];
                const points = rows
                    .map(r => ({ x: String(r[this.x] == null ? '' : r[this.x]), y: parseFloat(r[this.y]) || 0 }))
                    .filter(p => p.y > 0);
                const fmt = this.format_value;
                const self = this;
                const xfCfg = this.config.cross_filter || null;
                const chartOpts = {
                    type: 'treemap',
                    height: this.config.height || 360,
                    toolbar: { show: false },
                    fontFamily: 'inherit',
                };
                if (xfCfg) {
                    chartOpts.events = {
                        dataPointSelection: function (_e, _ctx, info) {
                            const s = (info && info.w && info.w.config.series) || [];
                            const seri = s[info.seriesIndex] || {};
                            const pt = (seri.data || [])[info.dataPointIndex] || {};
                            cross_filter_emit(self, pt.x);
                        },
                    };
                }
                const opts = {
                    chart: chartOpts,
                    series: [{ data: points }],
                    legend: { show: false },
                    dataLabels: {
                        enabled: true,
                        style: { fontSize: '12px', fontWeight: 600 },
                        formatter: function (text, op) {
                            const v = op && op.value != null ? op.value : 0;
                            return [text, fmt(v)];
                        },
                        offsetY: -4,
                    },
                    plotOptions: {
                        treemap: {
                            distributed: true,
                            enableShades: false,
                        },
                    },
                    tooltip: {
                        y: { formatter: (v) => (Number(v) || 0).toLocaleString() },
                    },
                };
                if (Array.isArray(this.config.colors) && this.config.colors.length) {
                    opts.colors = this.config.colors;
                }
                if (this.chart) {
                    try { this.chart.destroy(); } catch (e) {}
                    this.chart = null;
                }
                this.chart = new ApexCharts(this.$refs.chart, opts);
                await this.chart.render();
            } catch (error) {
                console.log(error);
            } finally {
                this.busy = false;
            }
        },
    },
})

Vue.component('chart-heatmap', {
    // Heatmap matrix. config = {
    //   data: [{ report, x, y, value, seri, domains }], height, colors:[{from,to,color}]
    // }
    // Mỗi row duy nhất của `seri` → 1 series (Y axis). `x` → X axis category. `value` → cell intensity.
    template: `<div style="position:relative"><div ref="chart"></div><div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--brand"></span></div></div>`,
    name: 'chartHeatmap',
    props: {
        config:      { type: Object, default: () => ({}) },
        options:     { type: Object },
        dates_start: {}, dates_end: {}, dates: {},
        domains:     { type: Array, default: () => [] },
        title:       { type: String, default: '' },
    },
    data() { return { busy: false, chart: null }; },
    mounted() { this.render_chart(); },
    beforeDestroy() { if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; } },
    watch: {
        dates_start() { this.render_chart(); },
        dates_end()   { this.render_chart(); },
        config()      { this.render_chart(); },
        domains()     { this.render_chart(); },
    },
    methods: {
        async fetch_rows() {
            const d0 = (this.config.data && this.config.data[0]) || {};
            const baseDomains = Array.isArray(d0.domains) ? d0.domains : [];
            const configDomains = Array.isArray(this.config.domains) ? this.config.domains : [];
            const domains = baseDomains.concat(configDomains).concat(this.domains);
            const res = await this.$http.post(Route.url('rp-data'), {
                report_id: d0.report,
                fetchall: true,
                domains,
                options: {
                    dates_start: this.dates_start, dates_end: this.dates_end,
                    use_cache: true, force_refresh: _rp_should_force(),
                    limit: this.config.limit || 10000,
                },
            });
            return (res && res.body && res.body.data) || [];
        },
        async render_chart() {
            if (this.busy) return;
            this.busy = true;
            try {
                const d0 = (this.config.data && this.config.data[0]) || {};
                const rows = await this.fetch_rows();
                const xKey = d0.x, yKey = d0.y, valKey = d0.value || d0.z;
                // Build series: mỗi yKey = 1 series, data = [{x, y: value}]
                const bySeri = {};
                const xOrder = this.config.x_order || [];
                const seenX = [];
                for (const r of rows) {
                    const sk = String(r[yKey]);
                    const xv = String(r[xKey]);
                    if (!bySeri[sk]) bySeri[sk] = {};
                    bySeri[sk][xv] = Number(r[valKey]) || 0;
                    if (!seenX.includes(xv)) seenX.push(xv);
                }
                const xCats = xOrder.length ? xOrder : seenX;
                const yOrder = this.config.y_order || Object.keys(bySeri);
                const series = yOrder.map(sk => ({
                    name: sk,
                    data: xCats.map(xv => ({ x: xv, y: (bySeri[sk] && bySeri[sk][xv]) || 0 })),
                }));
                const heatmapOpts = { shadeIntensity: 0.6 };
                if (Array.isArray(this.config.ranges) && this.config.ranges.length) {
                    heatmapOpts.colorScale = { ranges: this.config.ranges };
                }
                const opts = {
                    chart: { type: 'heatmap', height: this.config.height || 360, toolbar: { show: false } },
                    series,
                    dataLabels: { enabled: true, style: { fontSize: '14px', fontWeight: 700, colors: ['#fff'] } },
                    colors: this.config.palette || ['#4f46e5'],
                    plotOptions: { heatmap: heatmapOpts },
                    xaxis: { type: 'category', title: { text: this.config.xaxis && this.config.xaxis.title } },
                    yaxis: { reversed: true, title: { text: this.config.yaxis && this.config.yaxis.title } },
                    grid: { padding: { right: 20 } },
                    tooltip: { y: { formatter: (v) => (Number(v) || 0).toLocaleString() } },
                };
                if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; }
                this.chart = new ApexCharts(this.$refs.chart, opts);
                await this.chart.render();
            } catch (e) { console.log('chart-heatmap', e); }
            finally { this.busy = false; }
        },
    },
});

Vue.component('chart-scatter', {
    // Scatter plot dùng ApexCharts. config = {
    //   data: [{ report, x, y, seri, label, domains }], height, xaxis:{title, reverse}, yaxis:{title, formatter}
    // }
    template: `<div style="position:relative"><div ref="chart"></div><div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--brand"></span></div></div>`,
    name: 'chartScatter',
    props: {
        config:      { type: Object, default: () => ({}) },
        options:     { type: Object },
        dates_start: {}, dates_end: {}, dates: {},
        domains:     { type: Array, default: () => [] },
        title:       { type: String, default: '' },
        getdata:     {},
    },
    data() {
        return { busy: false, chart: null };
    },
    mounted() { this.render_chart(); },
    beforeDestroy() { if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; } },
    watch: {
        dates_start() { this.render_chart(); },
        dates_end()   { this.render_chart(); },
        config()      { this.render_chart(); },
        domains()     { this.render_chart(); },
    },
    methods: {
        async fetch_rows() {
            const d0 = (this.config.data && this.config.data[0]) || {};
            const baseDomains = Array.isArray(d0.domains) ? d0.domains : [];
            const configDomains = Array.isArray(this.config.domains) ? this.config.domains : [];
            const domains = baseDomains.concat(configDomains).concat(this.domains);
            const res = await this.$http.post(Route.url('rp-data'), {
                report_id: d0.report,
                fetchall: true,
                domains,
                options: {
                    dates_start: this.dates_start, dates_end: this.dates_end,
                    use_cache: true, force_refresh: _rp_should_force(),
                    limit: this.config.sample || d0.sample || 500,
                },
            });
            return (res && res.body && res.body.data) || [];
        },
        async render_chart() {
            if (this.busy) return;
            this.busy = true;
            try {
                const d0 = (this.config.data && this.config.data[0]) || {};
                const rows = (this.getdata && typeof this.getdata === 'function')
                    ? await this.getdata(this)
                    : await this.fetch_rows();
                const xKey = d0.x, yKey = d0.y, zKey = d0.z, seriKey = d0.seri;
                const isBubble = !!zKey;
                const groups = {};
                for (const r of rows) {
                    const k = seriKey ? (r[seriKey] || 'Khác') : (d0.label || 'Customers');
                    if (!groups[k]) groups[k] = [];
                    const x = Number(r[xKey]) || 0;
                    const y = Number(r[yKey]) || 0;
                    if (isBubble) {
                        groups[k].push([x, y, Number(r[zKey]) || 0]);
                    } else {
                        groups[k].push([x, y]);
                    }
                }
                const series = Object.keys(groups).map(name => ({ name, data: groups[name] }));
                const money = (v) => {
                    const n = parseFloat(v);
                    if (isNaN(n)) return '';
                    if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + 'B';
                    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
                    if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + 'k';
                    return n.toLocaleString();
                };
                const xaxisCfg = this.config.xaxis || {};
                const yaxisCfg = this.config.yaxis || {};
                const opts = {
                    chart: {
                        type: isBubble ? 'bubble' : 'scatter',
                        height: this.config.height || 360,
                        zoom: { enabled: !isBubble, type: 'xy' },
                        toolbar: { show: false },
                        events: {
                            mounted: (ctx) => {
                                const el = ctx && ctx.el;
                                if (el) el.addEventListener('wheel', (e) => { e.stopPropagation(); }, { passive: true, capture: true });
                            },
                        },
                    },
                    series,
                    xaxis: {
                        type: 'numeric',
                        tickAmount: xaxisCfg.tickAmount,
                        reversed: !!xaxisCfg.reverse,
                        title: { text: xaxisCfg.title || '' },
                        labels: { formatter: xaxisCfg.format === 'money' ? money : (v) => Math.round(v) },
                    },
                    yaxis: {
                        title: { text: yaxisCfg.title || '' },
                        labels: { formatter: yaxisCfg.format === 'money' ? money : (v) => Math.round(v) },
                        tickAmount: yaxisCfg.tickAmount,
                        min: 0,
                    },
                    markers: { size: this.config.marker_size || (isBubble ? 0 : 5), strokeWidth: 0, fillOpacity: 0.7 },
                    legend: { position: 'bottom', horizontalAlign: 'center', show: series.length > 1 },
                    grid: { borderColor: '#f1f1f1', strokeDashArray: 3 },
                    tooltip: {
                        shared: false, intersect: true,
                        x: { formatter: (v) => (xaxisCfg.format === 'money' ? money(v) : Math.round(v)) + (xaxisCfg.suffix || '') },
                        y: { formatter: (v) => (yaxisCfg.format === 'money' ? money(v) : v.toLocaleString()) + (yaxisCfg.suffix || '') },
                    },
                };
                if (isBubble) {
                    opts.plotOptions = { bubble: { minBubbleRadius: 8, maxBubbleRadius: (this.config.max_bubble_radius || 60) } };
                }
                if (this.config.show_labels) {
                    // Chỉ show label ở point có z (volume) lớn nhất của mỗi series → tránh label chồng.
                    opts.dataLabels = {
                        enabled: true,
                        formatter: (_, meta) => {
                            const s = series[meta.seriesIndex];
                            if (!s || !s.data || !s.data.length) return '';
                            let maxIdx = 0, maxZ = -Infinity;
                            for (let i = 0; i < s.data.length; i++) {
                                const pt = s.data[i];
                                const z = isBubble ? (pt[2] || 0) : (pt[1] || 0);
                                if (z > maxZ) { maxZ = z; maxIdx = i; }
                            }
                            return meta.dataPointIndex === maxIdx ? s.name : '';
                        },
                        style: { fontSize: '10px', fontWeight: 500, colors: ['#555'] },
                        background: { enabled: false },
                        offsetY: -15,
                    };
                }
                if (Array.isArray(this.config.colors) && this.config.colors.length) opts.colors = this.config.colors;
                if (this.chart) { try { this.chart.destroy(); } catch (e) {} this.chart = null; }
                this.chart = new ApexCharts(this.$refs.chart, opts);
                await this.chart.render();
            } catch (e) { console.log('chart-scatter', e); }
            finally { this.busy = false; }
        },
    },
});

Vue.component('chart-funnel', {
    template: `
<div class="chart-funnel" style="position:relative">
    <div v-for="(st, i) in stagesView" :key="st.label">
        <div class="funnel-row">
            <div class="funnel-label">{{st.label}}</div>
            <div class="funnel-bar-wrap">
                <div class="funnel-bar" :style="barStyle(i)">
                    <span class="funnel-value">{{fmt(st.value)}}</span>
                </div>
            </div>
            <div class="funnel-pct">{{pctOfMax(i)}}</div>
        </div>
        <div v-if="i < stagesView.length - 1" class="funnel-delta">
            ▼ {{conversionPct(i, i+1)}} chuyển đổi
        </div>
    </div>
    <div v-if="busy" style="position:absolute;top:0;left:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,0.75);z-index:10"><span class="kt-spinner kt-spinner--brand"></span></div>
</div>`,
    name: 'chartFunnel',
    props: {
        config:      { type: Object, default: () => ({}) },
        options:     { type: Object },
        dates_start: {}, dates_end: {}, dates: {},
        domains:     { type: Array, default: () => [] },
        title:       { type: String, default: '' },
    },
    data() {
        // config.stages = [{ label, report, y, color, domains }]
        // config.report = fallback report nếu stage không có report
        return { busy: false, stagesView: (this.config.stages || []).map(s => Object.assign({}, s, { value: 0 })) };
    },
    mounted() { this.load_data(); },
    watch: {
        dates_start() { this.load_data(); },
        dates_end()   { this.load_data(); },
        config()      { this.load_data(); },
        domains()     { this.load_data(); },
    },
    computed: {
        maxValue() {
            const vs = this.stagesView.map(s => Number(s.value) || 0);
            return vs.length ? Math.max.apply(null, vs) : 0;
        },
    },
    methods: {
        load_report_data(reportId, extraDomains, cache) {
            const key = reportId + '|' + JSON.stringify(extraDomains || []);
            if (cache && cache[key]) return cache[key];
            const base = Array.isArray(this.config.domains) ? this.config.domains : [];
            const domains = base.concat(this.domains).concat(extraDomains || []);
            const p = this.$http.post(Route.url('rp-data'), {
                report_id: reportId,
                fetchall: true,
                domains,
                options: { dates_start: this.dates_start, dates_end: this.dates_end, use_cache: true, force_refresh: _rp_should_force() },
            }).then(res => (res.body.data && res.body.data[0]) || null);
            if (cache) cache[key] = p;
            return p;
        },
        async load_data() {
            if (this.busy) return;
            this.busy = true;
            const cache = {};
            const raw = this.config.stages || [];
            const results = await Promise.all(raw.map(s => {
                const reportId = s.report || this.config.report;
                if (!reportId || !s.y) return Promise.resolve(null);
                return this.load_report_data(reportId, s.domains, cache);
            }));
            this.stagesView = raw.map((s, i) => Object.assign({}, s, {
                value: results[i] ? (Number(results[i][s.y]) || 0) : 0,
            }));
            this.busy = false;
        },
        fmt(n) {
            const v = Number(n) || 0;
            return v.toLocaleString('vi-VN');
        },
        pctOfMax(i) {
            const max = this.maxValue;
            if (!max) return '0.0%';
            const v = Number(this.stagesView[i].value) || 0;
            return (v / max * 100).toFixed(1) + '%';
        },
        conversionPct(from, to) {
            const a = Number(this.stagesView[from].value) || 0;
            const b = Number(this.stagesView[to].value)   || 0;
            if (!a) return '0.0%';
            return (b / a * 100).toFixed(1) + '%';
        },
        barStyle(i) {
            const max = this.maxValue;
            const v = Number(this.stagesView[i].value) || 0;
            const pct = max > 0 ? Math.max((v / max) * 100, 2) : 0;
            const color = this.stagesView[i].color || this.defaultColor(i);
            return { width: pct + '%', background: color };
        },
        defaultColor(i) {
            const palette = ['#3b82f6', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];
            return palette[i % palette.length];
        },
    },
});

Vue.component('chart-filter-buttons', {
    template:
        '<div class="chart-filter-buttons d-flex flex-wrap" style="gap:8px;padding:4px 0">' +
            '<button v-for="btn in (config.buttons||[])" :key="btn.label"' +
            ' class="btn btn-sm"' +
            ' :class="[btn.class || config.buttonClass || \'btn-primary\', isActive(btn) ? \'active\' : \'\']"' +
            ' @click="toggle(btn)"' +
            ' :disabled="!btn.domain||btn.domain[2]==null">' +
                '<i v-if="isActive(btn)" class="fa fa-check mr-1"></i>{{btn.label}}' +
            '</button>' +
        '</div>',
    props: {
        config:      { type: Object, default: function(){ return {}; } },
        domains:     { type: Array,  default: function(){ return []; } },
        title: {type: String}, dates_start: {}, dates_end: {},
    },
    methods: {
        isActive: function(btn) {
            if (!btn.domain || btn.domain[2] == null) return false;
            var f = btn.domain[0], v = btn.domain[2];
            return this.domains.some(function(d){
                return Array.isArray(d) && d[0]===f && String(d[2])===String(v);
            });
        },
        toggle: function(btn) {
            if (!btn.domain || btn.domain[2] == null) return;
            this.$emit('apply-filter', [btn.domain[0], btn.domain[1],
                this.isActive(btn) ? null : btn.domain[2]]);
        },
    },
})
