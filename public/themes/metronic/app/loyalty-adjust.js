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
                // Màn thành viên gộp điểm tiêu dùng và điểm xét hạng vào MỘT dòng, nên modal
                // phải cho chọn điều chỉnh loại nào — nếu không thì không còn đường nào cộng/trừ
                // điểm xét hạng thủ công.
                var choices = [{ id: row.point_type, name: row.point_type_name || '', kind: 'spend' }];
                if (row.rank_point_type) {
                    choices.push({
                        id: row.rank_point_type,
                        name: row.rank_point_type_name || 'Điểm xét hạng',
                        kind: 'rank',
                    });
                }
                this.adjustForm = {
                    show: true,
                    owner: row.owner,
                    customer: row.customer,
                    point_type: row.point_type,
                    point_choices: choices,
                    customer_name: row.customer_name || row.customer_code || ('#' + row.customer),
                    type: 'add',
                    magnitude: 1,
                    note: '',
                    expires_at: null,
                    saving: false,
                };
            },
            /** Loại điểm đang chọn trong modal — nguồn cho nhãn và cho luật ẩn ngày hết hạn. */
            adjust_selected_point: function () {
                var f = this.adjustForm;
                if (!f || !f.point_choices) return null;
                for (var i = 0; i < f.point_choices.length; i++) {
                    if (f.point_choices[i].id === f.point_type) return f.point_choices[i];
                }
                return null;
            },
            do_adjust: function () {
                var vm = this;
                var f = this.adjustForm;
                var sel = this.adjust_selected_point();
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
                    expires_at: (sel && sel.kind === 'rank') ? null : (f.expires_at || null),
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
