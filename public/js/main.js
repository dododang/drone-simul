// 입구: 주소에 ?play 가 있으면 게임 화면, 없으면 홈 화면
const params = new URLSearchParams(location.search);
if (params.has('play')) {
  document.body.classList.add('playing');
  await import('./game.js');
} else {
  document.body.classList.add('home');
  await import('./home.js');
}
