var _ = require('lodash');

var all_pages = [];

function search(source, query){
    let rs = [];
    for(let page of source){
        if (page.url.indexOf(query) >= 0 || (page.text.toLowerCase().indexOf(query) >= 0)){
            rs.push(page);
        }
        if (page.children && page.children.length){
            rs = rs.concat(search(page.children, query));
        }
    }
    return rs;
}

function NavBuilder() {
    const pages = [];
    this.pages = pages;
}

NavBuilder.prototype.search = function(query){
    query = query || '';
    return search(all_pages, query.toLowerCase());
}

NavBuilder.prototype.add = function(item){
    if (Array.isArray(item)){
        this.pages = this.pages.concat(item);
    }else{
        this.pages.push(item);
    }
}

function addAsChild(pages, item){
    for(let i=0; i<pages.length; i++){
        if (item.parent == pages[i].id){
            if (pages[i].children){
                pages[i].children.push(item);
            }else{
                pages[i].children = [item];
            }
            return true;
        }else{
            if (pages[i].children){
                let rs = addAsChild(pages[i].children, item);
                if (rs) return true;
            }
        }
    }
    return false;
}

NavBuilder.prototype.register = function(menu){
    if (Array.isArray(menu)){
        this.pages = this.pages.concat(menu);
        all_pages = all_pages.concat(menu);
    }else{
        this.pages.push(menu);
        all_pages.push(menu);
    }
}

NavBuilder.prototype.insert = function(pos, menu){
    this.pages.splice(pos, 0, menu);
}

NavBuilder.prototype.build = function(req){
    return this.build_pages(this.pages, req);
}

NavBuilder.prototype.build_pages = function (pages, req) {
    //check for permission
    //consider caching this becuase it takes time to run this?
    //TODO: force reload permission if something changed in database
    let display_pages = [];
    for(let i=0; i<pages.length; i++){
        let page = Object.assign({}, pages[i]);
        if (page.onlyRole && !req.isInRole(page.onlyRole)) continue;
        if (page.p && !req.allowTo(page.p)) continue;
        if (page.any){
            let allow = false;
            for(let j=0; j<page.any.length; j++){
                if (req.allowTo(page.any[j])){
                    allow = true; break;
                }
            }
            if (!allow) continue;
        }
        if (page.children){
            let _to_remove = [];
            for(let child of page.children){
                if (child.p && !req.allowTo(child.p)){
                    //remove this one from the list.
                    _to_remove.push(child.id);
                }
            }
            page.children = page.children.filter(c => !_to_remove.includes(c.id));
        }
        if (page.parent == 'root'){
            display_pages.push(page);
        }else{
            addAsChild(display_pages, page);
        }
    }
    return display_pages;
}

module.exports = NavBuilder;