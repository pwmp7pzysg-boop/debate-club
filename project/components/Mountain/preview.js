  var names = ['المناظر الكفء','المناظر المتقدم','المناظر المحترف','مدرّب المناظرات','سفير المناظرة العالمي'];
  var ring = ['var(--medal-bronze)','var(--medal-silver)','var(--medal-gold)','var(--bee-thu)','var(--brand)'];
  var top = [470, 382, 294, 206, 92], counts = [5, 4, 3, 2, 1], box = document.getElementById('lv'), k = 0;
  names.forEach(function (n, i) {
    var d = document.createElement('div');
    d.style.cssText = 'position:absolute;left:0;right:0;top:' + (top[i] - 40) + 'px;display:flex;flex-direction:column;align-items:center';
    var row = '<div style="display:flex">';
    for (var j = 0; j < counts[i]; j++) { k++; row += '<span style="width:36px;height:36px;margin:0 -3px;border-radius:50%;background:#faecdb;color:var(--accent);display:grid;place-items:center;font: 600 12px var(--font-sans);border:3px solid ' + ring[i] + '">ع' + k + '</span>'; }
    d.innerHTML = row + '</div><div style="height:28px;margin-top:4px;padding:0 14px;border-radius:999px;background:rgba(10,46,93,.92);color:#fff;display:flex;align-items:center;gap:8px;font: 600 13px var(--font-sans)"><span style="color:#f9c75a;font-weight: 600">' + (i + 1) + '</span>' + n + '</div>';
    box.appendChild(d);
  });
