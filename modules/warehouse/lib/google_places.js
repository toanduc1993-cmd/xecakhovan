const querystring = require('querystring');

const BASE_URL = 'https://maps.googleapis.com/maps/api/place/';

class GooglePlacesAPI {
    async _do_get(path, qs) {
        const url = BASE_URL + path + '?' + querystring.stringify(qs);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Google Places API error: ${res.status}`);
        return res.json();
    }

    find_place(key, text) {
        return this._do_get('findplacefromtext/json', { key, input: text, inputtype: 'textquery' });
    }

    place_detail(key, id) {
        return this._do_get('details/json', { key, place_id: id, fields: 'address_component,adr_address,business_status,formatted_address,name,place_id,plus_code,type,url' });
    }
}

module.exports = GooglePlacesAPI;
