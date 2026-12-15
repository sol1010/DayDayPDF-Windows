export function makeRenderKey(page, zoom) {
  return zoom + ':' + page.src + ':' + page.idx + ':' + page.rot + ':' +
    (page.resize ? page.resize.join('x') : '') + ':' +
    (page.blank ? page.blank.join('x') : '') + ':' +
    (page.crop ? page.crop.join(',') : '');
}

const imageRevisions = new WeakMap();
let nextRevision = 0;
function imageRevision(object) {
  const previous = imageRevisions.get(object);
  if (previous?.data === object.data) return previous.id;
  const id = ++nextRevision;
  imageRevisions.set(object, { data: object.data, id });
  return id;
}

export function makeThumbKey(page) {
  return page.src + ':' + page.idx + ':' + page.rot + ':' +
    (page.resize ? page.resize.join('x') : '') + ':' +
    (page.blank ? page.blank.join('x') : '') + ':' +
    (page.crop ? page.crop.join(',') : '') + ':' +
    JSON.stringify(page.texts.map(object => ({
      ...object,
      _id: 0,
      data: object.data ? imageRevision(object) : undefined,
    })));
}
