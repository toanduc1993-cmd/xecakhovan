# Report


## Pivot

Cấu hình meta như sau:

```json
{
    "meta": {
    "pivot": {
      "key": "product_code",
      "sort_header": true, //sap xep header theo truong _sortkey
      "values": [
        "quantity",
        "price"
      ],
      "columns": [
        "product_code",
        "product_name",
        "product_unit"
      ],
      "group_by": [
        "week_number"
      ],
      "total_label": "Tổng tháng", //optional. thêm 1 cột tổng ở cuối.
      "subtotal": ["product_code"],
      "summary": true, //Thêm 1 dòng tổng ở cuối.
    }
  }
}
```