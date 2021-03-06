const moment = require('moment');
const bent = require('bent');
const querystring = require('querystring');

function to_urlencoded(object){
    let pair = []
    for(k in object){
        pair.push(k+'='+object[k])
    }
    return pair.join('&');
}

class GooglePlacesAPI{
    constructor(){
        this._get = bent('https://maps.googleapis.com/maps/api/place/', 'GET', 'json');
    }

    _do_get(url, qs){
        return this._get(url + '?' + querystring.stringify(qs))
    }

    find_place(key, text){
        return this._do_get('findplacefromtext/json', {key, input: text, inputtype: 'textquery'});
    }

    place_detail(key, id){
        return this._do_get('details/json', {key, place_id: id, fields: 'address_component,adr_address,business_status,formatted_address,name,place_id,plus_code,type,url'});
    }
}

module.exports = GooglePlacesAPI;