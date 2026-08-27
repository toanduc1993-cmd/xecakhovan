/* Shared Vue mixin cho modal điều chỉnh điểm thủ công (loyalty).
 * Dùng kèm partial members/_adjust_modal.pug.
 * View dùng mixin có thể định nghĩa on_adjusted() để reload sau khi lưu. */
(function (global) {
    global.LoyaltyAdjustMixin = {
        data: function () {
            return { adjustForm: { show: false } };
        },
        methods: {
            open_adjust: function (row) {
                this.adjustForm = {
                    show: true,
                    owner: row.owner,
                    customer: row.customer,
                    point_type: row.point_type,
                    point_type_name: row.point_type_name || '',
                    // 'rank' = điểm xét hạng: ẩn ô ngày hết hạn (backend luôn ép NULL).
                    point_kind: row.point_kind || 'spend',
                    customer_name: row.customer_name || row.customer_code || ('#' + row.customer),
                    type: 'add',
                    magnitude: 1,
                    note: '',
                    expires_at: null,
                    saving: false,
                };
            },
            do_adjust: function () {
                var vm = this;
                var f = this.adjustForm;
                var mag = Number(f.magnitude);
                if (!mag || mag <= 0) {
                    toastr.error('Số điểm phải lớn hơn 0');
                    return;
                }
                var points = f.type === 'sub' ? -Math.abs(mag) : Math.abs(mag);
                f.saving = true;
                $fn.model.execute('loyalty.point.adjustment', 'adjust', [{
                    owner: f.owner,
                    customer: f.customer,
                    point_type: f.point_type,
                    points: points,
                    note: f.note,
                    // Điểm xét hạng không có hạn dùng — không gửi lên để khỏi bị nuốt im lặng.
                    expires_at: f.point_kind === 'rank' ? null : (f.expires_at || null),
                }]).then(function (res) {
                    f.saving = false;
                    if (res && res.ok) {
                        toastr.success(res.message || 'Đã điều chỉnh điểm');
                        f.show = false;
                        if (typeof vm.on_adjusted === 'function') vm.on_adjusted();
                    } else {
                        toastr.error((res && res.message) || 'Thất bại');
                    }
                }).catch(function () {
                    f.saving = false;
                    toastr.error('Thất bại');
                });
            },
        },
    };
})(window);
