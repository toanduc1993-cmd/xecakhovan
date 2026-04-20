const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

/**
 * View elementary cho heatmap: 1 row / (customer × group) có tọa độ.
 * - Chỉ bao gồm customer có address với lat/lng đã geocoded.
 * - Filter nhóm BTNET và is_primary do rp.basic.domains quản lý.
 */
class BTDMemberGeo extends Model {
    constructor(db){
        super("vw_btd_member_geo", {
            id:                  {pk: true, datatype: DATATYPES.INTEGER, label: 'ID'},
            customer:            {datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            customer_name:       {datatype: DATATYPES.STRING, label: 'Tên KH'},
            customer_created_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày tạo KH'},
            owner:               {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            group_id:            {datatype: DATATYPES.INTEGER, label: 'Nhóm ID', relationship: {model: 'sale.customer.group'}},
            group_code:          {datatype: DATATYPES.STRING, label: 'Nhóm code'},
            group_name:          {datatype: DATATYPES.STRING, label: 'Nhóm'},
            is_primary:          {datatype: DATATYPES.INTEGER, label: 'Là nhóm chính'},
            all_group_ids:       {datatype: DATATYPES.ARRAY_INT, label: 'Tất cả nhóm KH'},
            lat:                 {datatype: DATATYPES.FLOAT, label: 'Latitude'},
            lng:                 {datatype: DATATYPES.FLOAT, label: 'Longitude'},
            province_id:         {datatype: DATATYPES.INTEGER, label: 'Tỉnh ID'},
            province:            {datatype: DATATYPES.STRING, label: 'Tỉnh'},
            district_id:         {datatype: DATATYPES.INTEGER, label: 'Huyện ID'},
            district:            {datatype: DATATYPES.STRING, label: 'Huyện'},
        }, db);
        this.name = "btd.member.geo";
    }

    async search(domains, options) {
        const groupDomain = (domains || []).find(
            d => Array.isArray(d) && d[0] === 'group_id' && d[1] === '='
        );
        if (!groupDomain) return super.search(domains, options);

        const processed = domains
            .filter(d => !(Array.isArray(d) && d[0] === 'group_id'))
            .concat([['all_group_ids', '&&', [groupDomain[2]]]]);
        return super.search(processed, options);
    }

    async _drop(){}

    async init(){
        const text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        WITH customer_owner AS (
            SELECT DISTINCT customer, owner
            FROM sale_order
            WHERE status <> 1 AND status <> 90
        ),
        customer_group_ranked AS (
            SELECT
                mem.customer,
                g.id   AS group_id,
                g.code AS group_code,
                g.name AS group_name,
                ROW_NUMBER() OVER (
                    PARTITION BY mem.customer
                    ORDER BY CASE g.code
                        WHEN 'KA'     THEN 1
                        WHEN 'SILON'  THEN 2
                        WHEN 'SHOP'   THEN 3
                        WHEN 'CANHAN' THEN 4
                        ELSE 99
                    END, g.id
                ) AS rn
            FROM sale_customer_group_member mem
            JOIN sale_customer_group g ON g.id = mem.customer_group
        )
        SELECT
            ROW_NUMBER() OVER (ORDER BY c.id, cg.group_id) AS id,
            c.id                AS customer,
            c.name              AS customer_name,
            c.created_at        AS customer_created_at,
            co.owner,
            cg.group_id,
            cg.group_code,
            cg.group_name,
            CASE WHEN cg.rn = 1 THEN 1 ELSE 0 END AS is_primary,
            ARRAY_AGG(cg.group_id) OVER (PARTITION BY c.id) AS all_group_ids,
            a.lat,
            a.lng,
            a.province_id,
            a.province,
            a.district_id,
            a.district
        FROM wh_customer c
        JOIN customer_group_ranked cg ON cg.customer = c.id
        LEFT JOIN res_address a ON a.id = c.address
        LEFT JOIN customer_owner co ON co.customer = c.id
        WHERE a.lat IS NOT NULL AND a.lng IS NOT NULL
        `;
        return this.pool.query(text);
    }

    async sync(){
        return this.init();
    }

    async write(){}

    permissions(){
        return {
            read: auth.VIEW.id,
        }
    }
}

module.exports = BTDMemberGeo;
