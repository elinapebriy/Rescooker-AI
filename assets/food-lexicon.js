// Daftar bahan pangan umum + frasa non-pangan untuk validasi input.
// Tambah entri di sini saat menemukan bahan lokal yang belum dikenali.
window.RESCOOKER_FOOD_LEXICON = {
  foods: [
    // Sayur
    'kangkung', 'bayam', 'sawi', 'sawi hijau', 'sawi putih', 'pakcoy', 'bok choy',
    'kol', 'kubis', 'wortel', 'kentang', 'tomat', 'terong', 'terung', 'timun',
    'mentimun', 'labu siam', 'labu kuning', 'buncis', 'kacang panjang', 'kacang merah',
    'kacang hijau', 'kacang tanah', 'jagung', 'jagung muda', 'putren', 'brokoli',
    'kembang kol', 'seledri', 'daun bawang', 'bawang daun', 'bawang merah',
    'bawang putih', 'bawang bombay', 'bombay', 'cabai', 'cabe', 'cabai rawit',
    'cabe rawit', 'paprika', 'jamur', 'jamur tiram', 'jamur kuping', 'taoge',
    'toge', 'tauge', 'pare', 'oyong', 'gambas', 'daun singkong', 'daun pepaya',
    'daun kemangi', 'kemangi', 'selada', 'lettuce', 'bit', 'lobak', 'nangka muda',
    'jantung pisang', 'rebung', 'asparagus', 'edamame', 'kacang kapri', 'kapri',
    'kacang polong', 'kecipir', 'daun kelor', 'kelor', 'genjer', 'pucuk ubi',
    'bunga pepaya', 'daun katu', 'katu',

    // Protein
    'telur', 'telur ayam', 'telur bebek', 'telur puyuh', 'ayam', 'daging ayam',
    'dada ayam', 'paha ayam', 'sayap ayam', 'sapi', 'daging sapi', 'daging giling',
    'kambing', 'daging kambing', 'ikan', 'ikan lele', 'lele', 'ikan nila', 'nila',
    'ikan mujair', 'mujair', 'ikan tongkol', 'tongkol', 'ikan tuna', 'tuna',
    'ikan salmon', 'salmon', 'ikan kembung', 'kembung', 'ikan teri', 'teri',
    'ikan asin', 'udang', 'cumi', 'sotong', 'kerang', 'tahu', 'tahu putih',
    'tahu kuning', 'tempe', 'tempe gembus', 'oncom', 'bakso', 'sosis', 'nugget',
    'hati ayam', 'ceker', 'usus', 'daging asap', 'ikan bandeng', 'bandeng',
    'ikan gurame', 'gurame', 'ikan patin', 'patin', 'ikan mas', 'ikan kakap',
    'kakap', 'ikan tenggiri', 'tenggiri', 'kepiting', 'lobster', 'tiram',

    // Karbohidrat
    'nasi', 'nasi putih', 'nasi merah', 'beras', 'beras merah', 'beras ketan',
    'ketan', 'mie', 'mi', 'mie instan', 'mi instan', 'bihun', 'kwetiau',
    'pasta', 'spaghetti', 'makaroni', 'roti', 'roti tawar', 'tepung',
    'tepung terigu', 'tepung beras', 'tepung tapioka', 'tapioka', 'maizena',
    'oatmeal', 'havermut', 'ubi', 'ubi jalar', 'singkong', 'talas', 'sagu',
    'lontong', 'ketupat', 'bubur',

    // Bumbu dan bahan masak
    'garam', 'gula', 'gula pasir', 'gula merah', 'gula batu', 'merica', 'lada',
    'lada hitam', 'lada putih', 'kecap', 'kecap manis', 'kecap asin', 'saus',
    'saus tomat', 'saus sambal', 'sambal', 'minyak', 'minyak goreng', 'mentega',
    'margarin', 'santan', 'kaldu', 'kaldu bubuk', 'penyedap', 'jahe', 'kunyit',
    'lengkuas', 'laos', 'serai', 'sereh', 'daun salam', 'daun jeruk',
    'kayu manis', 'cengkeh', 'pala', 'ketumbar', 'jintan', 'asam', 'asam jawa',
    'terasi', 'vanili', 'baking soda', 'baking powder', 'soda kue', 'cuka',
    'air', 'es', 'es batu', 'teh', 'kopi', 'cokelat', 'coklat', 'madu', 'selai',
    'susu', 'susu kental manis', 'susu bubuk', 'keju', 'yogurt', 'yoghurt',
    'krim', 'whipped cream', 'agar-agar', 'gelatin', 'ragi', 'fermipan',

    // Buah dan biji
    'pisang', 'apel', 'jeruk', 'jeruk nipis', 'mangga', 'pepaya', 'semangka',
    'melon', 'nanas', 'anggur', 'stroberi', 'strawberry', 'blueberry',
    'alpukat', 'jambu', 'jambu biji', 'salak', 'rambutan', 'duku', 'durian',
    'manggis', 'pir', 'kiwi', 'lemon', 'markisa', 'sawo', 'sirsak', 'nangka',
    'cempedak', 'kelapa', 'kelapa muda', 'almond', 'kacang almond', 'kismis',
    'kurma', 'prune', 'kedelai', 'kacang kedelai', 'kacang mede', 'mete',
    'kenari', 'wijen', 'biji chia', 'quinoa', 'oat', 'millet', 'sorgum',

    // Kemasan dan olahan
    'sarden', 'kornet', 'biskuit', 'kerupuk', 'cereal', 'sereal', 'granola',
    'muesli', 'makanan kaleng', 'ikan kaleng', 'buah kaleng', 'selai kacang',
    'peanut butter', 'mayones', 'mayonaise', 'bumbu instan', 'bumbu jadi',
    'tepung bumbu', 'abon', 'dendeng', 'es krim', 'kue', 'bolu', 'donat',
    'martabak'
  ],
  nonFood: [
    'mobil', 'motor', 'sepeda', 'sepeda motor', 'pesawat', 'kapal', 'kereta',
    'bus', 'truk', 'angkot', 'becak', 'komputer', 'laptop', 'hp', 'handphone',
    'ponsel', 'smartphone', 'tablet', 'ipad', 'televisi', 'tv', 'radio',
    'speaker', 'headset', 'earphone', 'kamera', 'kulkas', 'freezer',
    'mesin cuci', 'ac', 'kipas', 'lampu', 'charger', 'kabel', 'remote',
    'baju', 'kaos', 'kemeja', 'celana', 'jaket', 'sepatu', 'sandal', 'tas',
    'dompet', 'topi', 'kacamata', 'buku', 'pulpen', 'pensil', 'kertas',
    'kardus', 'plastik', 'sabun', 'sampo', 'pasta gigi', 'sikat gigi',
    'deterjen', 'pewangi', 'obat', 'vitamin', 'masker', 'tisu', 'popok',
    'piring', 'gelas', 'mangkuk', 'sendok', 'garpu', 'pisau', 'talenan',
    'panci', 'wajan', 'kompor', 'rice cooker', 'blender', 'microwave', 'oven',
    'meja', 'kursi', 'lemari', 'kasur', 'bantal', 'selimut', 'pintu',
    'jendela', 'kaca', 'cermin', 'dinding', 'lantai', 'uang', 'kunci',
    'jam tangan', 'gelang', 'cincin', 'kalung', 'kucing', 'anjing', 'kelinci',
    'hamster', 'burung', 'ikan hias', 'ayam peliharaan', 'tanaman', 'pot',
    'bunga', 'tanah', 'besi', 'semen', 'cat', 'lem', 'gunting', 'paku',
    'martil', 'bor', 'oli', 'bensin', 'solar', 'rokok', 'vape', 'bir', 'wine',
    'alkohol', 'minyak kayu putih', 'air keras', 'sabun cuci piring'
  ]
};
