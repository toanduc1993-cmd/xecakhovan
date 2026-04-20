const { BaseTrigger } = require('../base');

class EstablishedDateTrigger extends BaseTrigger {
}

EstablishedDateTrigger.id = 'established_date';
EstablishedDateTrigger.source = 'schedule';
EstablishedDateTrigger.date_field = 'established_at';

module.exports = EstablishedDateTrigger;
