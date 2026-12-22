// Sets the saved light or dark choice before the page paints, so it never flashes the other one.
try { var m = localStorage.getItem('tt.theme'); if (m === 'light' || m === 'dark') document.documentElement.dataset.theme = m; } catch (e) {}
