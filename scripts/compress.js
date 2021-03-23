const minify = require('@node-minify/core');
const gcc = require('@node-minify/google-closure-compiler');
const css = require('@node-minify/clean-css');
const noCompress = require('@node-minify/no-compress');

async function compressCss(){
    return new Promise((resolve, reject) => {
        minify({
            compressor: css,
            input: [
                './public/themes/metronic/vendors/general/perfect-scrollbar/css/perfect-scrollbar.css',
                './public/themes/metronic/vendors/general/bootstrap-datepicker/dist/css/bootstrap-datepicker3.css',
                './public/themes/metronic/vendors/general/bootstrap-datetime-picker/css/bootstrap-datetimepicker.css',
                './public/themes/metronic/vendors/general/bootstrap-timepicker/css/bootstrap-timepicker.css',
                './public/themes/metronic/vendors/general/bootstrap-daterangepicker/daterangepicker.css',
                //'./public/themes/metronic/vendors/general/owl.carousel/dist/assets/owl.carousel.css',
                //'./public/themes/metronic/vendors/general/owl.carousel/dist/assets/owl.theme.default.css',
                './public/themes/metronic/vendors/general/summernote/dist/summernote.css',
                './public/themes/metronic/vendors/general/bootstrap-markdown/css/bootstrap-markdown.min.css',
                './public/themes/metronic/vendors/general/animate.css/animate.css',
                './public/themes/metronic/vendors/general/toastr/build/toastr.css',
                './public/themes/metronic/vendors/general/sweetalert2/dist/sweetalert2.css',
                './public/themes/metronic/default/base/style.bundle.css',
                './public/themes/metronic/default/base/mydatatable.css',
                './public/themes/metronic/default/skins/header/base/light.css',
                './public/themes/metronic/default/skins/header/menu/light.css',
                './public/themes/metronic/default/skins/brand/dark.css',
                './public/themes/metronic/default/skins/aside/dark.css',
            ],
            output: './public/themes/metronic/app/bundle/all.min.css',
            callback: function(err, min) {
                if (err){
                    reject(err)
                }else{
                    resolve(true);
                }
            }
        });
    });
}
function compressJs(){
    return new Promise((resolve, reject) => {
        minify({
            compressor: noCompress,
            input: [
                './public/themes/metronic/vendors/general/popper.js/dist/umd/popper.js',
                './public/themes/metronic/vendors/general/bootstrap/dist/js/bootstrap.min.js',
                './public/themes/metronic/vendors/general/js-cookie/src/js.cookie.js',
                './public/themes/metronic/vendors/general/moment/min/moment.min.js',
                './public/themes/metronic/vendors/general/tooltip.js/dist/umd/tooltip.min.js',
                './public/themes/metronic/vendors/general/perfect-scrollbar/dist/perfect-scrollbar.js',
                './public/themes/metronic/vendors/general/sticky-js/dist/sticky.min.js',
                './public/themes/metronic/vendors/general/wnumb/wNumb.js',
                './public/themes/metronic/vendors/general/bootstrap-datepicker/dist/js/bootstrap-datepicker.min.js',
                './public/themes/metronic/vendors/custom/components/vendors/bootstrap-datepicker/init.js',
                './public/vendors/elfinder/js/elfinder.min.js',
                './public/vendors/elfinder/js/extras/editors.default.min.js',
                './public/vendors/vue/vue.min.js',
                './public/vendors/vue/resource.min.js',
                './public/vendors/cleave/cleave.min.js',
                './public/vendors/numeral/numeral.min.js',
                './public/vendors/numeral/locales.min.js',
                './public/themes/metronic/vendors/custom/vue/common.js',
                './public/themes/metronic/vendors/general/block-ui/jquery.blockUI.js',
                //'./public/themes/metronic/vendors/general/bootstrap-maxlength/src/bootstrap-maxlength.js',
                './public/themes/metronic/vendors/general/handlebars/dist/handlebars.js',
                './public/themes/metronic/vendors/general/owl.carousel/dist/owl.carousel.js',
                './public/themes/metronic/vendors/general/autosize/dist/autosize.js',
                './public/themes/metronic/vendors/general/toastr/build/toastr.min.js',
                './public/themes/metronic/vendors/general/es6-promise-polyfill/promise.min.js',
                './public/themes/metronic/vendors/general/sweetalert2/dist/sweetalert2.min.js',
                './public/themes/metronic/vendors/custom/components/vendors/sweetalert2/init.js',
                './public/themes/metronic/default/base/scripts.bundle.js',
            ],
            output: './public/themes/metronic/app/bundle/all.min.js',
            callback: function(err, min) {
                if (err){
                    reject(err);
                }else{
                    resolve(true);
                }

            }
        });
    });
}

compressCss().then(r => {
    console.log("css compressed");
    return compressJs();
}).then(r => {
    console.log("javascript compressed");
}).catch(e => {
    console.log(e);
});


/**
 * 
    './public/themes/metronic/vendors/general/jquery/dist/jquery.js',
    './public/themes/metronic/vendors/general/popper.js/dist/umd/popper.js',
    './public/themes/metronic/vendors/general/bootstrap/dist/js/bootstrap.min.js',
    './public/themes/metronic/vendors/general/js-cookie/src/js.cookie.js',
    './public/themes/metronic/vendors/general/moment/min/moment.min.js',
    './public/themes/metronic/vendors/general/tooltip.js/dist/umd/tooltip.min.js',
    './public/themes/metronic/vendors/general/perfect-scrollbar/dist/perfect-scrollbar.js',
    './public/themes/metronic/vendors/general/sticky-js/dist/sticky.min.js',
    './public/themes/metronic/vendors/general/wnumb/wNumb.js',
    './public/vendors/elfinder/js/elfinder.min.js',
    './public/vendors/elfinder/js/extras/editors.default.min.js',
    './public/vendors/vue/vue-2.5.16.min.js',
    './public/vendors/vue/resource.min.js',
    './public/themes/metronic/vendors/custom/vue/common.js',
    './public/themes/metronic/vendors/general/block-ui/jquery.blockUI.js',
    './public/themes/metronic/vendors/general/bootstrap-maxlength/src/bootstrap-maxlength.js',
    './public/themes/metronic/vendors/general/bootstrap-select/dist/js/bootstrap-select.js',
    './public/themes/metronic/vendors/general/bootstrap-switch/dist/js/bootstrap-switch.js',
    './public/themes/metronic/vendors/custom/components/vendors/bootstrap-switch/init.js',
    './public/themes/metronic/vendors/general/select2/dist/js/select2.full.js',
    './public/themes/metronic/vendors/general/ion-rangeslider/js/ion.rangeSlider.js',
    './public/themes/metronic/vendors/general/handlebars/dist/handlebars.js',
    './public/themes/metronic/vendors/general/nouislider/distribute/nouislider.js',
    './public/themes/metronic/vendors/general/owl.carousel/dist/owl.carousel.js',
    './public/themes/metronic/vendors/general/autosize/dist/autosize.js',
    './public/themes/metronic/vendors/general/toastr/build/toastr.min.js',
    './public/themes/metronic/vendors/general/es6-promise-polyfill/promise.min.js',
    './public/themes/metronic/vendors/general/sweetalert2/dist/sweetalert2.min.js',
    './public/themes/metronic/vendors/custom/components/vendors/sweetalert2/init.js',
    './public/themes/metronic/default/base/scripts.bundle.js',
 */

