const { BaseTrigger } = require('../base');

class ManualTrigger extends BaseTrigger {
}

ManualTrigger.id = 'manual';
ManualTrigger.source = 'manual';

module.exports = ManualTrigger;
