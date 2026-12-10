import {createRequire} from 'node:module';
import {dirname,resolve} from 'node:path';
const require=createRequire(new URL('../../../package.json',import.meta.url));
export function feasibilityConfig(){
  if(process.env.COSMAKER_SPARK_FEASIBILITY!=='true'&&process.env.COSMAKER_DOGSTAR_RELEASE_BUILD!=='true')return {};
  // Keep the full browser Firestore distribution; Node gRPC/protobuf uses eval forbidden in workerd.
  return {webpack(config,{isServer}){if(isServer)config.resolve.alias['@firebase/firestore$']=resolve(dirname(require.resolve('@firebase/firestore')),'index.esm.js');return config;}};
}
