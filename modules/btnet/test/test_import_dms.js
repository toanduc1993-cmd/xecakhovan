const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { classifyMember } = require('../scripts/import-dms');

describe('R-BE-5 · import-dms classifyMember', () => {
    it('VINmart/AEON/MM Mega → N1', () => {
        assert.equal(classifyMember(['VINmart']), 'N1');
        assert.equal(classifyMember(['AEON', 'Khác']), 'N1');
        assert.equal(classifyMember(['MM Mega']), 'N1');
    });
    it('NPP → N2', () => {
        assert.equal(classifyMember(['NPP']), 'N2');
    });
    it('còn lại / rỗng → N3', () => {
        assert.equal(classifyMember(['Tạp hóa']), 'N3');
        assert.equal(classifyMember([]), 'N3');
        assert.equal(classifyMember(null), 'N3');
    });
});
