import { platformHostRails, platformDragGuide, platformEdit } from '../../src/editor/model/platforms.js';

export function savedEndpointEdit(project) {
  const saved=project.extensions.stationReexecution.platformEdit;
  const feature=project.features.find(f=>f.id===saved.id),data=feature.extensions.railwayPlatform;
  const rails=platformHostRails(project),guide=platformDragGuide(project,feature,rails),q=data.center[0],location=guide(q);
  // Replay the exact base-station change persisted by the reported drag.
  const originStation=location.baseStation-(saved.start-data.constraint.start)*location.baseLength;
  return {feature,edit:platformEdit(project,feature,{kind:'end',index:saved.index,q,originStation,guide},rails)};
}
