const axios = require('axios');
const querystring = require('querystring');

class GeocodingService {
    constructor(apiKey) {
        this.apiKey = apiKey;
        this.baseURL = 'https://rsapi.goong.io/';
    }

    /** GET JSON từ Goong REST (axios — thay bent đã gỡ; axios ném khi status >= 400). */
    async _get(path) {
        const res = await axios.get(this.baseURL + path, { timeout: 15000 });
        return res.data;
    }

    async geocode(addressText) {
        try {
            const qs = querystring.stringify({
                address: addressText,
                api_key: this.apiKey
            });
            const result = await this._get('Geocode?' + qs);
            if (result.status === 'OK' && result.results && result.results.length > 0) {
                const location = result.results[0].geometry.location;
                return { lat: location.lat, lng: location.lng };
            }
            return null;
        } catch (e) {
            console.error('Goong Geocoding error:', e.message);
            return null;
        }
    }

    /** Reverse geocode: toạ độ → địa chỉ chữ (formatted_address). null nếu không có. */
    async reverseGeocode(lat, lng) {
        if (lat == null || lng == null) return null;
        try {
            const qs = querystring.stringify({
                latlng: `${lat},${lng}`,
                api_key: this.apiKey
            });
            const result = await this._get('Geocode?' + qs);
            if (result.status === 'OK' && result.results && result.results.length > 0) {
                return result.results[0].formatted_address || null;
            }
            return null;
        } catch (e) {
            console.error('Goong Reverse Geocoding error:', e.message);
            return null;
        }
    }

    async geocodeAddress(addressRecord) {
        const parts = [
            addressRecord.line1,
            addressRecord.ward,
            addressRecord.district,
            addressRecord.province
        ].filter(p => p && p.trim());
        if (parts.length === 0) return null;
        const addressText = parts.join(', ');
        return this.geocode(addressText);
    }
}

module.exports = GeocodingService;
