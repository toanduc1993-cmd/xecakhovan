const printable = require("../core/db/models/res.printable");

let model = new printable({app: {}});

let wb = model.print("./template.xlsx", {code: "ABC", items: [{code: "item1"},{code: "item2"}]});
//var saveOptions = new aspose.cells.XlsSaveOptions();
wb.save("./result.xlsx");