(function () {
  var english = function () {
    return ofmp.locale() === 'en';
  };

  ofmp.registerCommand({
    id: 'summary',
    title: english() ? 'Show project summary' : '显示项目概况',
    description: english()
      ? 'Shows the project name, object count and selection count.'
      : '显示项目名称、对象数量和已选对象数量。',
    run: function () {
      var project = ofmp.project.get() || {};
      var features = Array.isArray(project.features) ? project.features : [];
      var selected = ofmp.selection.get() || [];
      var name = project.name || (english() ? 'Untitled project' : '未命名项目');
      if (english()) {
        ofmp.notify(
          'Hello from ' + plugin.name + ': ' + name + ' — ' +
          features.length + ' objects, ' + selected.length + ' selected.'
        );
      } else {
        ofmp.notify(
          '来自 ' + plugin.name + ' 的问候：' + name + ' — ' +
          features.length + ' 个对象，已选 ' + selected.length + ' 个。'
        );
      }
    }
  });
})();
