import type {EpgProgram, LoadedCatalog} from '../types/iptv';

function generateRollingEpg(channelIds: string[]): Record<string, EpgProgram[]> {
  const now = Date.now();
  const baseHour = Math.floor(now / 3600000) * 3600000;
  const titles = [
    'Sabah Bülteni & Canlı Yayın',
    'Belgesel Kuşağı: Gezegenimiz',
    'Sinema Özel Gösterimi',
    'Teknoloji ve Bilim Dünyası',
    'Akşam Ana Haber',
    'Gece Kuşağı: Açık Oturum',
  ];

  const map: Record<string, EpgProgram[]> = {};
  channelIds.forEach((cid, cIdx) => {
    const programs: EpgProgram[] = [];
    for (let slot = -2; slot < 6; slot++) {
      const start = baseHour + slot * 3600000;
      const end = start + 3600000;
      const title = titles[(cIdx + slot + 10) % titles.length];
      programs.push({
        id: `${cid}_${slot}`,
        channelId: cid,
        title,
        description: `${title} — Açık kaynak canlı yayın akışı.`,
        start,
        end,
        hasArchive: slot < 0,
      });
    }
    map[cid] = programs;
  });
  return map;
}

export function getOpenSourceStarterCatalog(): LoadedCatalog {
  const liveChannels = [
    {
      id: 'open_live_1',
      num: 1,
      name: 'Mux Adaptive 4K Test TV',
      streamUrl: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      categoryId: 'open_cat_uhd',
      categoryName: '4K & Adaptive HLS',
      epgChannelId: 'open_live_1',
      tvArchive: true,
      tvArchiveDuration: 3,
    },
    {
      id: 'open_live_2',
      num: 2,
      name: 'Apple BipBop Multi-Audio',
      streamUrl: 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/master.m3u8',
      categoryId: 'open_cat_uhd',
      categoryName: '4K & Adaptive HLS',
      epgChannelId: 'open_live_2',
      tvArchive: true,
      tvArchiveDuration: 3,
    },
    {
      id: 'open_live_3',
      num: 3,
      name: 'Tears of Steel Cinema Stream',
      streamUrl: 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8',
      categoryId: 'open_cat_cinema',
      categoryName: 'Açık Sinema Kanalları',
      epgChannelId: 'open_live_3',
      tvArchive: false,
    },
    {
      id: 'open_live_4',
      num: 4,
      name: 'Sintel Live Showcase HD',
      streamUrl: 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8',
      categoryId: 'open_cat_cinema',
      categoryName: 'Açık Sinema Kanalları',
      epgChannelId: 'open_live_4',
      tvArchive: true,
      tvArchiveDuration: 1,
    },
    {
      id: 'open_live_5',
      num: 5,
      name: 'Action Sports & Parkour HD',
      streamUrl: 'https://bitmovin-a.akamaihd.net/content/MI201109210084_1/m3u8s/f08e80da-bf1d-4e3d-8899-f0f6155f6efa.m3u8',
      categoryId: 'open_cat_sports',
      categoryName: 'Spor & Aksiyon',
      epgChannelId: 'open_live_5',
      tvArchive: false,
    },
  ];

  return {
    liveCategories: [
      {categoryId: 'open_cat_uhd', categoryName: '4K & Adaptive HLS'},
      {categoryId: 'open_cat_cinema', categoryName: 'Açık Sinema Kanalları'},
      {categoryId: 'open_cat_sports', categoryName: 'Spor & Aksiyon'},
    ],
    liveChannels,
    vodCategories: [
      {categoryId: 'vod_scifi', categoryName: 'Bilim Kurgu'},
      {categoryId: 'vod_anim', categoryName: 'Animasyon & Macera'},
    ],
    vodItems: [
      {
        id: 'vod_tos',
        name: 'Tears of Steel',
        streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
        poster: '/src/assets/images/vod_scifi_odyssey_1796277725987.jpg',
        backdrop: '/src/assets/images/cinema_ambient_backdrop_1796277726101.jpg',
        categoryId: 'vod_scifi',
        categoryName: 'Bilim Kurgu',
        rating: '8.4',
        year: '2012',
        duration: '12 dk',
        genre: 'Bilim Kurgu, Aksiyon',
        director: 'Ian Hubert',
        cast: 'Derek de Lint, Sergio Hasselbaink, Rogier Schippers',
        plot: 'Amsterdam’da bir grup savaşçı ve bilim insanı, geçmişte yaşanan büyük bir robot krizini tersine çevirmek için son bir mücadeleye girişir.',
      },
      {
        id: 'vod_bbb',
        name: 'Big Buck Bunny',
        streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
        poster: '/src/assets/images/vod_forest_tale_1796277725937.jpg',
        backdrop: '/src/assets/images/cinema_ambient_backdrop_1796277726101.jpg',
        categoryId: 'vod_anim',
        categoryName: 'Animasyon & Macera',
        rating: '8.7',
        year: '2008',
        duration: '10 dk',
        genre: 'Animasyon, Komedi',
        director: 'Sacha Goedegebure',
        cast: 'Blender Open Movie Project',
        plot: 'Huzurlu ormanında yaşayan dev ve iyi kalpli tavşan Bunny, orman sakinlerine zorbalık yapan üç haylaz kemirgene unutamayacakları bir ders verir.',
      },
      {
        id: 'vod_sintel',
        name: 'Sintel',
        streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
        poster: '/src/assets/images/vod_cyber_noir_1796277727054.jpg',
        backdrop: '/src/assets/images/cinema_ambient_backdrop_1796277726101.jpg',
        categoryId: 'vod_anim',
        categoryName: 'Animasyon & Macera',
        rating: '8.9',
        year: '2010',
        duration: '15 dk',
        genre: 'Fantastik, Macera',
        director: 'Colin Levy',
        cast: 'Halina Reijn, Thom Hoffman',
        plot: 'Genç gezgin Sintel, yaralıyken kurtardığı ve Scales adını verdiği yavru ejderhayı bulmak için tehlikeli topraklarda destansı bir yolculuğa çıkar.',
      },
      {
        id: 'vod_elephants',
        name: 'Elephants Dream',
        streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4',
        poster: '/src/assets/images/vod_scifi_odyssey_1796277725987.jpg',
        backdrop: '/src/assets/images/cinema_ambient_backdrop_1796277726101.jpg',
        categoryId: 'vod_scifi',
        categoryName: 'Bilim Kurgu',
        rating: '7.9',
        year: '2006',
        duration: '11 dk',
        genre: 'Bilim Kurgu, Deneysel',
        director: 'Bassam Kurdali',
        cast: 'Tygo Gernandt, Cas Jansen',
        plot: 'Sonsuz mekanik odalardan oluşan gerçeküstü bir makinenin içinde Emo ve Proog, gerçekliğin sınırlarını keşfeder.',
      },
    ],
    seriesCategories: [
      {categoryId: 'ser_anthology', categoryName: 'Açık Sinema Antolojisi'},
    ],
    seriesItems: [
      {
        id: 'series_blender_anthology',
        name: 'Open Cinema Antolojisi',
        poster: '/src/assets/images/vod_forest_tale_1796277725937.jpg',
        backdrop: '/src/assets/images/cinema_ambient_backdrop_1796277726101.jpg',
        categoryId: 'ser_anthology',
        categoryName: 'Açık Sinema Antolojisi',
        rating: '9.1',
        year: '2024',
        genre: 'Bilim Kurgu, Animasyon',
        plot: 'Blender Vakfı tarafından Creative Commons lisansıyla yayınlanan kısa film ve animasyon seçkisi.',
        seasons: {
          '1': [
            {
              id: 'ep_s1_1',
              seasonNum: 1,
              episodeNum: 1,
              title: 'Bölüm 1: Big Buck Bunny',
              streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
              duration: '10 dk',
              overview: 'Ormanın dev koruyucusu ile üç haylaz kemirgenin eğlenceli mücadelesi.',
              stillUrl: '/src/assets/images/vod_forest_tale_1796277725937.jpg',
            },
            {
              id: 'ep_s1_2',
              seasonNum: 1,
              episodeNum: 2,
              title: 'Bölüm 2: Sintel',
              streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
              duration: '15 dk',
              overview: 'Kayıp yavru ejderhanın izinde geçen duygusal fantastik macera.',
              stillUrl: '/src/assets/images/vod_cyber_noir_1796277727054.jpg',
            },
          ],
          '2': [
            {
              id: 'ep_s2_1',
              seasonNum: 2,
              episodeNum: 1,
              title: 'Bölüm 1: Tears of Steel',
              streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4',
              duration: '12 dk',
              overview: 'Geleceğin Amsterdam’ında zaman ve yapay zeka temalı bilim kurgu hikayesi.',
              stillUrl: '/src/assets/images/vod_scifi_odyssey_1796277725987.jpg',
            },
          ],
        },
      },
    ],
    epgByChannel: generateRollingEpg(liveChannels.map((c) => c.id)),
  };
}
