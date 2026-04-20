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
        const xmode = (com.config.timeseries || com.config.timefill_unit)
            ? 'time'
            : ((com.chartopts && com.chartopts.xaxis && com.chartopts.xaxis.mode) || '');
        const fill_unit_norm = com.config.timefill_unit || (com.config.timeseries ? 'day' : null);
        let xval = xmode == 'time'
            ? (fill_unit_norm ? moment(row[config.x]).startOf(fill_unit_norm) : moment(row[config.x])).valueOf() + offset
            : row[config.x];
        series[seri_label].data.push([xval, parseInt(row[config.y])]);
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
                    xaxis = {
                        type: 'category',
                        labels: { rotate: 0, hideOverlappingLabels: true },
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
                const opts = {
                    chart: {
                        type: 'bar',
                        stacked: !!cfg.stack,
                        height: cfg.height || 360,
                        toolbar: { show: false },
                        animations: { enabled: true, speed: 400 },
                        fontFamily: 'inherit',
                    },
                    plotOptions: {
                        bar: {
                            columnWidth: cfg.columnWidth || '55%',
                            borderRadius: 4,
                            borderRadiusApplication: 'end',
                            borderRadiusWhenStacked: 'last',
                            dataLabels: { position: 'center' },
                        },
                    },
                    stroke: { show: true, width: 2, colors: ['transparent'] },
                    xaxis,
                    yaxis: {
                        labels: {
                            formatter: (v) => {
                                if (v == null) return '';
                                const n = parseFloat(v);
                                if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
                                if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
                                if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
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
                    options: { dates_start: this.dates_start, dates_end: this.dates_end },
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
        <div class="chart-kpi-label">{{title}}</div>
        <div class="chart-kpi-value">{{format_label(current)}}</div>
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
        // config = w.options = { data: [{report, y, growth}], icon }
        const src = (this.config.data && this.config.data[0]) || {};
        return {
            busy: false,
            report: src.report,
            y: src.y,
            showGrowth: src.growth !== false,
            current: 0,
            prev: null,
            diff: 0,
            percent: 0,
        };
    },
    computed: {
        iconClass: function () {
            const base = this.config.icon || 'flaticon-diamond';
            return base + ' chart-kpi-icon__i';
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
        load_report_data(from, to) {
            const d = Array.isArray(this.config.domains) ? this.config.domains : [];
            const domains = d.concat(this.domains);
            return this.$http.post(Route.url('rp-data'), {
                report_id: this.report,
                fetchall: true,
                domains,
                options: { dates_start: from, dates_end: to },
            }).then(res => res.body.data[0]);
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
            const curr = await this.load_report_data(this.dates_start, this.dates_end);
            this.current = curr ? curr[this.y] : 0;
            if (this.showGrowth) {
                const start = moment(this.dates_start).valueOf();
                const end   = moment(this.dates_end).valueOf();
                const prev  = await this.load_report_data(
                    moment(start - 1 - (end - start)),
                    moment(start - 1)
                );
                this.prev = prev ? prev[this.y] : 0;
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
