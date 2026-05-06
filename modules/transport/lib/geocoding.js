const bent = require('bent');
const querystring = require('querystring');

class GeocodingService {
    constructor(apiKey) {
        this.apiKey = apiKey;
        this._get = bent('https://rsapi.goong.io/', 'GET', 'json');
    }

    async geocode(addressText) {
        try {
            let qs = querystring.stringify({
                address: addressText,
                api_key: this.apiKey
            });
            let result = await this._get('Geocode?' + qs);
            if (result.status === 'OK' && result.results && result.results.length > 0) {
                let location = result.results[0].geometry.location;
                return { lat: location.lat, lng: location.lng };
            }
            return null;
        } catch (e) {
            console.error('Goong Geocoding error:', e.message);
            return null;
        }
    }

    async geocodeAddress(addressRecord) {
        let parts = [
            addressRecord.line1,
            addressRecord.ward,
            addressRecord.district,
            addressRecord.province
        ].filter(p => p && p.trim());
        if (parts.length === 0) return null;
        let addressText = parts.join(', ');
        return this.geocode(addressText);
    }
}

module.exports = GeocodingService;
