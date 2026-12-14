// ===== SOZLAMALAR (bir joydan o'zgartiriladi) =====
const CONFIG={startTokens:10,rightTokens:3,wrongTokens:1,minutes:25,
 // sinf: narx (token). Faqat 6-sinf bepul.
 price:{6:0,7:150,8:300,9:500,10:800,11:1000},
 specialPrice:100,
 freeEmails:["d.habibullayev@gmail.com","dxabibilloyev@gmail.com"],
 proPlusEmails:["d.habibullayev@gmail.com","dxabibilloyev@gmail.com"],
 // Token paketlari (Jamg'arma sahifasi)
 packs:[
  {id:"starter",tokens:50,sum:5000,label:"Boshlang‘ich paket",badge:""},
  {id:"standard",tokens:100,sum:10000,label:"O‘quvchi tanlovi",badge:"Ommabop"},
  {id:"large",tokens:300,sum:20000,label:"Katta jamg‘arma",badge:"Tejamkor"}
 ],
 // Karta orqali to'lov va admin sozlamalari
 payment:{
  card:"9860 1606 4264 6758",
  holder:"Sanjarbek Xabibilloyev",
  adminEmails:["sanjarbek7364@gmail.com","d.habibullayev@gmail.com","dxabibilloyev@gmail.com"]
 },
 // Firebase ulanishi
 firebase:{apiKey:"AIzaSyBj4ueSn5Gp_uOGxZSM-BAaj4iCj2RTYBI",projectId:"tarix-testlari",authDomain:"tarix-testlari.firebaseapp.com"}};
