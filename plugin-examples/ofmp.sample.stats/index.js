(function () {
  var english = function () {
    return ofmp.locale() === 'en';
  };

  function categoryOf(feature) {
    if (!feature || typeof feature !== 'object') return 'unknown';
    if (typeof feature.category === 'string' && feature.category.trim()) return feature.category.trim();
    return 'uncategorized';
  }

  function countCategories(features) {
    var counts = new Map();
    for (var i = 0; i < features.length; i += 1) {
      var category = categoryOf(features[i]);
      counts.set(category, (counts.get(category) || 0) + 1);
    }
    return Array.from(counts.entries()).sort(function (a, b) {
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    });
  }

  function formatCounts(counts) {
    if (!counts.length) return english() ? 'none' : '无';
    return counts.map(function (entry) { return entry[0] + ': ' + entry[1]; }).join(', ');
  }

  function summarize(features) {
    return english()
      ? features.length + ' objects (' + formatCounts(countCategories(features)) + ')'
      : features.length + ' 个对象（' + formatCounts(countCategories(features)) + '）';
  }

  ofmp.registerCommand({
    id: 'selection',
    title: english() ? 'Selection statistics' : '统计所选对象',
    description: english()
      ? 'Counts selected objects, optionally grouped by category.'
      : '统计已选对象数量及类别。',
    run: function () {
      var project = ofmp.project.get() || {};
      var features = Array.isArray(project.features) ? project.features : [];
      var selected = ofmp.selection.get() || [];
      if (!selected.length) {
        ofmp.notify(english() ? 'Nothing is selected.' : '当前没有选中对象。');
        return;
      }
      var ids = new Set(selected);
      var chosen = features.filter(function (feature) {
        return feature && ids.has(feature.id);
      });
      ofmp.notify(english()
        ? 'Selected: ' + summarize(chosen)
        : '已选：' + summarize(chosen));
    }
  });

  ofmp.registerCommand({
    id: 'copy-summary',
    title: english() ? 'Copy project summary' : '复制项目摘要',
    description: english()
      ? 'Copies project details and category counts to the clipboard.'
      : '把项目名称、对象数量、类别统计和选择数量复制到剪贴板。',
    run: async function () {
      var project = ofmp.project.get() || {};
      var features = Array.isArray(project.features) ? project.features : [];
      var selected = ofmp.selection.get() || [];
      var lines = [];
      lines.push((english() ? 'Project: ' : '项目：') + (project.name || (english() ? 'Untitled project' : '未命名项目')));
      lines.push((english() ? 'Objects: ' : '对象：') + features.length);
      lines.push((english() ? 'Selected: ' : '已选：') + selected.length);
      lines.push((english() ? 'Categories:' : '类别：'));
      var counts = countCategories(features);
      if (!counts.length) lines.push('  ' + (english() ? 'none' : '无'));
      for (var i = 0; i < counts.length; i += 1) {
        lines.push('  ' + counts[i][0] + ': ' + counts[i][1]);
      }
      lines.push((english() ? 'Plugin: ' : '插件：') + plugin.name + ' v' + plugin.version);
      await ofmp.clipboard.writeText(lines.join('\n'));
      ofmp.notify(english() ? 'Project summary copied.' : '项目摘要已复制到剪贴板。');
    }
  });
})();
