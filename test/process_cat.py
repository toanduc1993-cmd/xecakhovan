#!/usr/bin/env python
# -*- coding: utf-8 -*-

import re

text = open('./cat.csv', "r")
lines = text.read().split('\n')

dic = {}
codes = {}

def handle(line):
    line = line.strip()
    parts = line.split(">>")
    name = (parts[-1])
    code = re.sub(' +', '-', name.lower())
    code = re.sub('-+', '-', code).replace('"', "-in").replace("/", "-")
    code = re.sub('[,]', '', code)
    if code in codes:
        codes[code] = codes[code] + 1
        code += "-"+str(codes[code])
    else:
        codes[code] = 1

    if len(parts) == 1:
        #root part
        if (not line in dic):
            dic[line] = {}
            dic[line]['parent'] = ''
            dic[line]['code'] = code
            dic[line]['name'] = name
            dic[line]['fullname'] = line
    elif len(parts) > 1:
        #print(9)
        parent = ">>".join(parts[0:-1])
        if not parent in dic:
            handle(parent)
        dic[line] = {}
        dic[line]['parent'] = dic[parent]['code']
        dic[line]['code'] = code
        dic[line]['name'] = name
        dic[line]['fullname'] = line
    else:
        print('Error')

if __name__ == '__main__':
    for line in lines:
        handle(line)
    for key, val in dic.items():
        print("\t".join([val['code'], val['name'], val['parent'], val['fullname']]))