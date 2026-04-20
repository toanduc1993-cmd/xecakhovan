const { BaseTrigger } = require('../base');

class BirthdayTrigger extends BaseTrigger {
}

BirthdayTrigger.id = 'birthday';
BirthdayTrigger.source = 'schedule';
BirthdayTrigger.date_field = 'birthday';

module.exports = BirthdayTrigger;
