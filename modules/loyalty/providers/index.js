const registry = {
    condition:       {},
    reward:          {},
    trigger:         {},
    spend_condition: {},
    spend_limit:     {},
};
const meta = {
    condition:       {},
    reward:          {},
    trigger:         {},
    spend_condition: {},
    spend_limit:     {},
};

function register(kind, name, Class, info) {
    if (!registry[kind]) throw new Error(`unknown provider kind: ${kind}`);
    registry[kind][name] = Class;
    meta[kind][name] = Object.assign({ id: name }, info || {});
}

function create(kind, name, config) {
    const Class = registry[kind]?.[name];
    if (!Class) throw new Error(`provider not found: ${kind}/${name}`);
    return new Class(config);
}

function list(kind) {
    return Object.keys(registry[kind] || {});
}

function describe(kind) {
    return Object.values(meta[kind] || {});
}

function has(kind, name) {
    return !!registry[kind]?.[name];
}

// Built-in providers
register('condition', 'customer_group', require('./conditions/customer_group'),
    { label: 'Thuộc nhóm khách hàng', view: 'cond_customer_group' });
register('condition', 'member_tier',    require('./conditions/member_tier'),
    { label: 'Hạng thành viên',       view: 'cond_member_tier' });
register('condition', 'product',        require('./conditions/product'),
    { label: 'Chứa sản phẩm',         view: 'cond_product' });
register('condition', 'product_category', require('./conditions/product_category'),
    { label: 'Chứa nhóm sản phẩm',    view: 'cond_product_category' });
register('condition', 'product_combo',  require('./conditions/product_combo'),
    { label: 'Loại sản phẩm (combo)', view: 'cond_product_combo' });

register('reward', 'fixed_points',        require('./rewards/fixed_points'),
    { label: 'Điểm cố định',              view: 'reward_fixed' });
register('reward', 'order_value_points',  require('./rewards/order_value_points'),
    { label: 'Theo giá trị đơn hàng',     view: 'reward_order_value' });
register('reward', 'product_value_points', require('./rewards/product_value_points'),
    { label: 'Theo giá trị sản phẩm',     view: 'reward_product_value' });

register('trigger', 'order_created',     require('./triggers/order_created'),
    { label: 'Phát sinh đơn hàng',        view: 'trigger_order' });
register('trigger', 'birthday',          require('./triggers/birthday'),
    { label: 'Sinh nhật khách hàng',      view: 'trigger_birthday' });
register('trigger', 'established_date', require('./triggers/established_date'),
    { label: 'Ngày thành lập công ty',    view: 'trigger_established' });
register('trigger', 'member_anniversary', require('./triggers/member_anniversary'),
    { label: 'Kỷ niệm ngày tham gia',     view: 'trigger_member_anniversary' });
register('trigger', 'manual',           require('./triggers/manual'),
    { label: 'Gọi từ chương trình khác', view: 'trigger_manual' });

register('reward', 'run_program',        require('./rewards/run_program'),
    { label: 'Chạy chương trình khác',   view: 'reward_run_program' });
register('reward', 'combo_value_points', require('./rewards/combo_value_points'),
    { label: 'Theo giá trị hàng combo',  view: 'reward_combo_value' });

// Spend (tiêu điểm) eligibility conditions — tái dùng customer_group/member_tier
register('spend_condition', 'customer_group', require('./conditions/customer_group'),
    { label: 'Thuộc nhóm khách hàng', view: 'cond_customer_group' });
register('spend_condition', 'member_tier',    require('./conditions/member_tier'),
    { label: 'Hạng thành viên',       view: 'cond_member_tier' });
register('spend_condition', 'max_redemptions', require('./spend/max_redemptions'),
    { label: 'Giới hạn số lần đổi',   view: 'spend_max_redemptions' });
register('spend_condition', 'points_range',    require('./spend/points_range'),
    { label: 'Giới hạn điểm/lần (min/max)', view: 'spend_points_range' });
register('spend_condition', 'member_tenure',   require('./spend/member_tenure'),
    { label: 'Tuổi thành viên (số ngày kể từ tham gia)', view: 'spend_member_tenure' });

// Spend (tiêu điểm) — phần "áp dụng": tính mức trần điểm/lần (calculate → cap)
register('spend_limit', 'max_points',      require('./spend/max_points'),
    { label: 'Trần điểm/lần (cố định)', view: 'spend_limit_max_points' });
register('spend_limit', 'tier_max_points', require('./spend/tier_max_points'),
    { label: 'Trần điểm/lần theo hạng', view: 'spend_limit_tier_max_points' });
register('spend_limit', 'order_value_percent', require('./spend/order_value_percent'),
    { label: 'Trần theo % giá trị đơn', view: 'spend_limit_order_value' });

module.exports = {
    register,
    create,
    list,
    describe,
    has,
    registry,
    meta,
};
