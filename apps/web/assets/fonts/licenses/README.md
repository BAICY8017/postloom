# Bundled fonts / 随附字体

All fonts in `apps/web/assets/fonts/` are static instances redistributed under the
SIL Open Font License 1.1 (see `OFL-1.1.txt` and the per-family files in this folder).
File names follow the renderer's slot convention (`<slot>-<weight>.ttf`); the number is
the slot the renderer loads, not necessarily a weight the original family ships.

本目录字体均按 SIL OFL 1.1 再分发。文件名里的数字是渲染器的槽位约定，不代表原字体提供了对应字重。

| File | Family | Upstream |
| --- | --- | --- |
| `NotoSans-*.ttf` | Noto Sans | https://github.com/notofonts/latin-greek-cyrillic |
| `NotoSansSC-*.ttf`, `NotoSansTC-*.ttf`, `NotoSansJP-*.ttf` | Noto Sans CJK SC / TC / JP | https://github.com/notofonts/noto-cjk |
| `SerifSC-800.ttf`, `SerifTC-800.ttf`, `SerifJP-800.ttf` | Noto Serif SC / TC / JP | https://github.com/notofonts/noto-cjk |
| `Display-600.ttf`, `Display-700.ttf`, `SerifLatin-800.ttf` | Loom Display（由 Playfair Display 可变字体切出的静态实例，属修改版；上游声明了保留字体名，所以文件内名称已改为 Loom Display） | https://github.com/clauseggers/Playfair |
| `Cormorant-500.ttf` | Cormorant | https://github.com/CatharsisFonts/Cormorant |
| `ShipporiMincho-500.ttf` | Shippori Mincho | https://github.com/fontdasu/ShipporiMincho |
| `Smiley-800.ttf` | Smiley Sans (得意黑) | https://github.com/atelier-anchor/smiley-sans |
| `WenKai-800.ttf` | LXGW WenKai (霞鹜文楷) | https://github.com/lxgw/LxgwWenKai |
| `HuangYou-800.ttf` | ZCOOL QingKe HuangYou | https://github.com/google/fonts/tree/main/ofl/zcoolqingkehuangyou |
| `XiaoWei-800.ttf` | ZCOOL XiaoWei | https://github.com/google/fonts/tree/main/ofl/zcoolxiaowei |
| `KuaiLe-800.ttf` | ZCOOL KuaiLe | https://github.com/google/fonts/tree/main/ofl/zcoolkuaile |
| `MaShanZheng-800.ttf` | Ma Shan Zheng | https://github.com/google/fonts/tree/main/ofl/mashanzheng |

Family names were read from each file's name table. Reserved Font Names stay with their
owners; do not rename modified versions to the original family names.
