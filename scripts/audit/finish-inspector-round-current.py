from pathlib import Path
p=Path('src/editor/ui/editor-ui.js');s=p.read_text(encoding='utf8').replace('import { lockIcon }','import { lockIcon,eyeIcon }')
s=s.replace("hidden.has(c.id) || groupHidden ? '○' : '●'",'eyeIcon(!(hidden.has(c.id)||groupHidden))').replace("isHidden ? '○' : '●'",'eyeIcon(!isHidden)').replace("groupHidden ? '○' : '●'",'eyeIcon(!groupHidden)');p.write_text(s,encoding='utf8')
p=Path('src/planet/controller.js');s=p.read_text(encoding='utf8');s="import { eyeIcon } from '../editor/ui/icons.js';\n"+s if 'import { eyeIcon }' not in s else s
s=s.replace('(group ? hidden.has(key) : false) ? "○" : "●"','eyeIcon(!(group ? hidden.has(key) : false))').replace('isHidden ? "○" : "●"','eyeIcon(!isHidden)');p.write_text(s,encoding='utf8')
