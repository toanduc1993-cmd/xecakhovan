function travel(obj, path, val){
    let props;
    if (typeof path == 'string'){
        props = path.split('.');
    }else{
        props = path;
    }
    if (props.length == 0){
        return obj;
    }
    let prop = props[0];
    //if prop is an array
    if (/^[a-zA-Z_][a-zA-Z0-9_-]*\[\d+\]$/.test(prop)){
        let a = prop.slice(0, -1).split('[');
        prop = a[0];
        let i = parseInt(a[1]);
        if (!obj[prop]){
            obj[prop] = [];
        }
        if (props.length == 1 && val !== undefined){
            return obj[prop][i] = val;
        }
        if (!obj[prop][i]){
            obj[prop][i] = {};
        }
        return travel(obj[prop][i], props.slice(1), val);
    }else{
        if (props.length == 1 && val !== undefined){
            return obj[prop] = val;
        }
        if (!obj[prop]){
            obj[prop] = {};
        }
        return travel(obj[prop], props.slice(1), val);
    }
}

let obj = {};

travel(obj, 'name', 'new');
travel(obj, 'units[0].h[1]', 'new');
travel(obj, 'units[1].b[0]', 'new');
travel(obj, 'unit.name', 'new');
travel(obj, 'unit.code', 'new');

console.log(obj.units);