import { createProject as createDefaultProject } from '../../src/editor/model/model.js';
export function createProject(){const p=createDefaultProject();for(const id of ['motorway','trunk','primary','secondary','tertiary'])p.defaults[id]={smartRoadEnabled:false};return p;}
