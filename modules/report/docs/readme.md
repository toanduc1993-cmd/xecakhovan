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
      //Thêm 1 cột tăng trưởng so với kỳ trước.
      //Hiện tại chỉ có thể chạy nếu group_by theo 1 trường.
      "calculate": {
        "type": "percent_diff", 
        //percent_change  
        //nếu là percent_diff thì lấy value_kỳ này - value trước/value trước, 
        //nếu là percent_change thì lấy value kỳ này/value trước
        "label": "Tăng trưởng",
        "value": "value",
        "format": "number:0[.]0%"
      },
    }
  }
}
```