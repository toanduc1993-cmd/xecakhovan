const { BaseTrigger } = require('../base');

class MemberAnniversaryTrigger extends BaseTrigger {
}

MemberAnniversaryTrigger.id = 'member_anniversary';
MemberAnniversaryTrigger.source = 'schedule';
MemberAnniversaryTrigger.date_field = 'loyalty_member.joined_at';

module.exports = MemberAnniversaryTrigger;
