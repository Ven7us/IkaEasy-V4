import sandbox from '../sandbox.js';

const callbacks = {};
// path -> data-preparing class from tpl/<path>.js, or null when a template has none (tried once, not on every render)
const prepareModules = {};

async function loadPrepare(path) {
  if (!(path in prepareModules)) {
    prepareModules[path] = import(`../../tpl/${path}.js`).then(m => m.default || null, () => null);
  }
  return prepareModules[path];
}

sandbox.on('message', (event) => {
  if (event.data.subType === 'tpl_ready' && callbacks[event.data.form.key]) {
    callbacks[event.data.form.key](event.data.form.result);
    delete callbacks[event.data.form.key];
  }
});

export default async function render(path, data = {}, helpers = {}) {
  // if path ends with .ejs, remove it
  if (path.endsWith('.ejs')) {
    path = path.slice(0, -4);
  }

  const PrepareTpl = await loadPrepare(path);
  if (PrepareTpl) {
    try {
      data = new PrepareTpl(data, helpers).getData();
    } catch (error) {
      console.error(error);
    }
  }

  return new Promise((resolve) => {
    const key = `${path}:${Date.now()}:${Math.random()}`;
    callbacks[key] = resolve;

    sandbox.send('tpl_render', {
      key,
      path,
      params: data
    }, '*');
  });
}
