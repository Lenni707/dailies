// Curated daily games catalog for the Browse tab.
// Users can add any of these to their personal library in one click.
window.GAME_CATALOG = [
  // Word
  { name: "Wordle",      category: "Word",      blurb: "Five letters, six tries",                url: "https://www.nytimes.com/games/wordle/index.html", smartPaste: true },
  { name: "Hardle",      category: "Word",      blurb: "Wordle with inverted & shuffled clues",  url: "https://hardle.org", smartPaste: true },
  { name: "Connections", category: "Word",      blurb: "Group 16 words into four hidden themes", url: "https://www.nytimes.com/games/connections", smartPaste: true },
  { name: "Strands",     category: "Word",      blurb: "Uncover theme words in a letter grid",   url: "https://www.nytimes.com/games/strands", smartPaste: true },
  { name: "Quordle",     category: "Word",      blurb: "Solve four Wordles at once in 9 tries",  url: "https://www.merriam-webster.com/games/quordle", smartPaste: true },
  { name: "Octordle",    category: "Word",      blurb: "Solve eight Wordles at once",            url: "https://www.britannica.com/games/octordle", smartPaste: true },
  { name: "Dordle",      category: "Word",      blurb: "Two five-letter words simultaneously",   url: "https://zaratustra.itch.io/dordle", smartPaste: true },
  { name: "Waffle",      category: "Word",      blurb: "Swap letters into 6 intersecting words", url: "https://wafflegame.net/daily", smartPaste: true },
  { name: "Absurdle",    category: "Word",      blurb: "Adversarial Wordle that dodges guesses", url: "https://qntm.org/files/absurdle/absurdle.html", smartPaste: true },
  { name: "Contexto",    category: "Word",      blurb: "Find the secret word by AI similarity",  url: "https://contexto.me", smartPaste: true },
  { name: "Semantle",    category: "Word",      blurb: "Semantic word guessing puzzle",          url: "https://semantle.com", smartPaste: true },
  { name: "Spelling Bee",category: "Word",      blurb: "Make words from seven honeycomb letters",url: "https://www.nytimes.com/puzzles/spelling-bee", smartPaste: false },
  { name: "Letter Boxed",category: "Word",      blurb: "Connect letters around the square",      url: "https://www.nytimes.com/puzzles/letter-boxed", smartPaste: false },
  { name: "Phoodle",     category: "Word",      blurb: "Daily food-themed five-letter word",     url: "https://www.phoodle.net", smartPaste: true },
  { name: "Chainle",     category: "Word",      blurb: "Find one word that bridges the clues",   url: "https://playchainle.com", smartPaste: true },

  // Geography
  { name: "Farflung",    category: "Geography", blurb: "Find the place from map clues",          url: "https://farflung.game", smartPaste: true },
  { name: "GeoGrid",     category: "Geography", blurb: "Fill a 3×3 country grid with rare picks",url: "https://www.geogridgame.com", smartPaste: true },
  { name: "Worldle",     category: "Geography", blurb: "Guess the country from its silhouette",  url: "https://worldle.teuteuf.fr", smartPaste: true },
  { name: "Globle",      category: "Geography", blurb: "Find the mystery country on the globe",  url: "https://globle-game.com", smartPaste: true },
  { name: "Globle Capitals", category: "Geography", blurb: "Find the mystery capital on the globe", url: "https://globle-capitals.com", smartPaste: true },
  { name: "Travle",      category: "Geography", blurb: "Connect two countries border by border", url: "https://travle.earth", smartPaste: true },
  { name: "TimeGuessr",  category: "Geography", blurb: "Pin where and when a photo was taken",   url: "https://timeguessr.com", smartPaste: true },
  { name: "Tradle",      category: "Geography", blurb: "Guess the country from its exports",     url: "https://games.oec.world/en/tradle", smartPaste: true },
  { name: "Flagdle",     category: "Geography", blurb: "Identify the daily flag in six tries",   url: "https://www.flagdle.org", smartPaste: true },
  { name: "Flagle",      category: "Geography", blurb: "Reveal a flag tile by tile",             url: "https://flagle.io", smartPaste: true },

  // Trivia & History
  { name: "Chartered",   category: "Trivia",    blurb: "Pin the place, guess the year",          url: "https://playchartered.com", smartPaste: true },
  { name: "Krillion",    category: "Trivia",    blurb: "Rare answers score deeper",              url: "https://krillion.io", smartPaste: true },
  { name: "Plain",       category: "Trivia",    blurb: "Estimate the number",                    url: "https://playplain.app", smartPaste: true },
  { name: "Uncommet",    category: "Trivia",    blurb: "Rare-answer trivia to launch your rocket",url: "https://gamefinity.io/game/uncommet", smartPaste: true },
  { name: "Cosmillion",  category: "Trivia",    blurb: "Seven prompts — rarest valid answer wins",url: "https://cosmillion.com", smartPaste: true },
  { name: "Stranded",    category: "Trivia",    blurb: "Help a crashed alien with rare answers", url: "https://stranded.run", smartPaste: true },
  { name: "Clueffy",     category: "Trivia",    blurb: "Rare-answer trivia with an alien cadet", url: "https://clueffygame.app", smartPaste: true },
  { name: "Kabloom",     category: "Trivia",    blurb: "Climb 7 clues without repeating answers",url: "https://kabloom.io", smartPaste: true },
  { name: "Peakle",      category: "Trivia",    blurb: "Climb higher with strictly larger picks",url: "https://peakle.net", smartPaste: true },
  { name: "Chronophoto", category: "Trivia",    blurb: "Guess the exact year of 5 photos",       url: "https://www.chronophoto.app", smartPaste: true },
  { name: "Catfishing",  category: "Trivia",    blurb: "Guess the Wikipedia article from tags",  url: "https://catfishing.net", smartPaste: true },
  { name: "Factle",      category: "Trivia",    blurb: "Rank the top 5 answers in order",        url: "https://factle.app", smartPaste: true },

  // Logic & Numbers
  { name: "Nerdle",      category: "Logic",     blurb: "Daily math equation Wordle (8 tiles)",   url: "https://nerdlegame.com", smartPaste: true },
  { name: "NYT Mini",    category: "Logic",     blurb: "Quick 5x5 daily crossword puzzle",       url: "https://www.nytimes.com/crosswords/game/mini", smartPaste: false },
  { name: "Murdle",      category: "Logic",     blurb: "Daily whodunit logic grid mystery",      url: "https://murdle.com", smartPaste: false },
  { name: "Costcodle",   category: "Logic",     blurb: "Guess the price of a Costco item",       url: "https://costcodle.com", smartPaste: true },

  // Pop Culture
  { name: "Framed",      category: "Culture",   blurb: "Guess the movie from six stills",        url: "https://framed.wtf", smartPaste: true },
  { name: "Bandle",      category: "Culture",   blurb: "Guess the song instrument by instrument",url: "https://bandle.app", smartPaste: true },
  { name: "Box Office",  category: "Culture",   blurb: "Name the top 5 weekend movies",          url: "https://boxofficega.me", smartPaste: true },
  { name: "Cinematrix",  category: "Culture",   blurb: "Daily 3x3 movie trivia grid",            url: "https://www.vulture.com/article/daily-movie-grid-trivia-game-cinematrix.html", smartPaste: true },
];
