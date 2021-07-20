let definitions = [{
    cols: [], name: 1,
}, {}, {
    cols: [], name: 2
}]
definitions.sort((a, b) => {
    if (a.cols && !b.cols) return 1;
    if (b.cols && !a.cols) return -1;
    return 0;
})
console.log(definitions);