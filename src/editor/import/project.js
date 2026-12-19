import { validateProject } from '../model/model.js';
import { isPlanet } from '../../planet/coordinates.js';
import { projectedView } from '../../planet/reproject.js';
import { importMap } from '../../planet/transfer.js';
import { showForm } from '../ui/form.js';
import { runProgress } from '../ui/progress.js';
import { migrateLegacyEmbeddedImages } from './legacy-images.js';

export async function importProjectFile(
  file,
  { getProject, edit, placeOnPlanet, onDone, materializeReference = null },
) {
  const source = validateProject(JSON.parse(await file.text()));
  await migrateLegacyEmbeddedImages(source, { materialize: materializeReference });
  const target = getProject();
  if (isPlanet(target) && !isPlanet(source)) return placeOnPlanet(file);
  if (isPlanet(target) && isPlanet(source)) {
    await runProgress('合并星球项目', async (update) => {
      await update(20, '转换星球坐标');
      const converted = projectedView(source, target.extensions.planet);
      edit(() =>
        importMap(
          target,
          converted,
          { x: 0, y: 0, w: converted.extent.width, h: converted.extent.height, scale: 1 },
          false,
        ),
      );
      await update(90, '更新地图');
      onDone();
    });
    return;
  }
  showForm({
    id: 'mergeProject',
    title: '合并 OFMP 项目',
    fields: [
      { id: 'offsetX', label: '向右偏移 / m', type: 'number', value: 0, step: 'any' },
      { id: 'offsetY', label: '向下偏移 / m', type: 'number', value: 0, step: 'any' },
    ],
    apply: (values) => {
      runProgress('合并项目', async (update) => {
        await update(25, '复制对象与素材');
        edit(() => {
          importMap(
            target,
            source,
            {
              x: values.offsetX,
              y: values.offsetY,
              w: source.extent.width,
              h: source.extent.height,
              scale: 1,
            },
            false,
          );
          target.extent.width = Math.max(target.extent.width, values.offsetX + source.extent.width);
          target.extent.height = Math.max(target.extent.height, values.offsetY + source.extent.height);
        });
        await update(90, '更新地图');
        onDone();
      });
      return true;
    },
  });
}
