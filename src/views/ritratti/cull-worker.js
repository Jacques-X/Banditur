import { groupDuplicates } from './cull.js';

self.onmessage = ({ data }) => {
  self.postMessage(groupDuplicates(data));
};
