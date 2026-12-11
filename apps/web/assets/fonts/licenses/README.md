# Bundled fonts / 同梱フォント

All fonts in `apps/web/assets/fonts/` are static instances redistributed under the
SIL Open Font License 1.1 (see `OFL-1.1.txt` and the per-family files in this folder).
File names follow the renderer's slot convention (`<slot>-<weight>.ttf`); the number is
the slot the renderer loads, not necessarily a weight the original family ships.

このディレクトリのフォントは、すべて SIL OFL 1.1 に基づいて再配布しています。ファイル名の数字はレンダラーのスロット規約によるもので、元のフォントに対応するウェイトがあることを示すものではありません。

| File | Family | Upstream |
| --- | --- | --- |
| `NotoSans-*.ttf` | Noto Sans | https://github.com/notofonts/latin-greek-cyrillic |
| `NotoSansSC-*.ttf`, `NotoSansTC-*.ttf`, `NotoSansJP-*.ttf` | Noto Sans CJK SC / TC / JP | https://github.com/notofonts/noto-cjk |
| `SerifSC-800.ttf`, `SerifTC-800.ttf`, `SerifJP-800.ttf` | Noto Serif SC / TC / JP | https://github.com/notofonts/noto-cjk |
| `Display-600.ttf`, `Display-700.ttf`, `SerifLatin-800.ttf` | Loom Display（Playfair Display の可変フォントから切り出した静的インスタンスで、改変版にあたります。上流が予約フォント名を宣言しているため、ファイル内の名称は Loom Display に変更しています） | https://github.com/clauseggers/Playfair |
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
