const { BaseTrigger } = require('../base');

class OrderCreatedTrigger extends BaseTrigger {
}

OrderCreatedTrigger.id = 'order_created';
OrderCreatedTrigger.source = 'event';

module.exports = OrderCreatedTrigger;
