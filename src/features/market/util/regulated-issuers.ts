// Tokens whose issuer can freeze holders' tokens by design: regulated stablecoins and tokenized
// stocks. For them the freeze right is a caution, not a danger (A-11); for any other token it stays
// a danger. Matched by mint, never by symbol: a fake token can take any symbol.

/**
 * Regulated stablecoins on Solana, by mint:
 * - USDC — Circle, https://developers.circle.com/stablecoins/usdc-contract-addresses
 * - USDT — Tether, https://tether.to/en/supported-protocols
 * - PYUSD — Paxos, the Solana link on https://www.paxos.com/assets/pyusd (read 08.12)
 */
export const REGULATED_STABLECOINS: ReadonlyMap<string, string> = new Map([
  ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC'],
  ['Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 'USDT'],
  ['2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', 'PYUSD'],
])

/**
 * Tokenized stocks the app trades: DFlow's list (`https://quote-api.dflow.net/equities`, through Lunko
 * Edge `GET /swap/equities`), the same one the Market's stocks section and the swap screen use.
 * Taken 2026-12-08: 215 mints from two issuers, Backpack (194) and xStocks (21); a ticker may have one
 * mint from each. A stock missing here keeps the stricter rule (a freeze right is a danger), so the
 * list is refreshed when DFlow adds stocks.
 */
export const TOKENIZED_STOCKS: ReadonlySet<string> = new Set([
  // Backpack (194)
  'AALFWGekLbAgSW54dAmCwhCXKfX5z16N3wWNpMB5rdYK', // AAL
  'AASUXcQnUvyQi8KLTs42pm5i4oz3Nsmrnh1GB5XZtvHP', // AAOI
  'AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8', // AAPL
  'ABBVwWHRKef4fAGmcFgkXpD7K3BZgAufkHTVuP2DyaRd', // ABBV
  'ABNB56TteaTZG1S3DY2W8VMncQmHMvNCGaZgAba49CLP', // ABNB
  'ABTsKmCVRdFcq9dgiCRAmgGhwM8miifXTinYaBaN9N6j', // ABT
  'ACNiE9t6PQb38U5ETeUHiHKFc6bj1zjoDqLVvtqhjhPa', // ACN
  'ADBEwXnAgdFVj42y3ZCBouUjZ133875hVrbdQGpQfRCk', // ADBE
  'ADqtQq3fZLZzGHSMzhZwHx5v63dJes3wWRxRAHuDTJZH', // ADI
  'ALABN9xrge8LbvJmrE8xusXVXs7GNwtVxSuFQhXJnXSC', // ALAB
  'AMATEdemudkhfHEV3uWGqGHE8Dvg7ayBwqzC6dSoAH6r', // AMAT
  'AMC1qwR9KhiyrQBRPrxnfo4JfMeMZqEBvt5tgTytNNoc', // AMC
  'AMD8XwJXgQ9WV45Wyj9yFLejxzf2J6VM1PJY8bJEjeES', // AMD
  'AMGNAYYQMJUhQbEyRPQ2kcBoeWbbmb8Nu6WUtCqNxADD', // AMGN
  'AMZNw7cwU9L9c7ewZXxTws2PwQYxBGm2Rxg3FLDBJz9B', // AMZN
  'ANETj2ubx2yiqx49rLC3gts7FjWFqb4xFc2tktSe4z6w', // ANET
  'ANTBTZQ1EUuTxUs3tfeampxdqTWPHmwyJmcWj4xoAyNe', // ANT
  'ARMbSB1MBRQrY6PNMao1HdQ431VafC6JRJCsGZ2Yv3iJ', // ARM
  'ASMLjWiCGtRVmKNA46MGAe4juDeZW9gxfgovAVuXBmpp', // ASML
  'ASTSZrfAbXCZT8gtYyWQp4Lkqm6D5f3j9iN65YhT6fqj', // ASTS
  'AVGoo4BQGsEfAmu4HU2deZTaTmLoqB3q3EzKXqAANGYD', // AVGO
  'AXPgyGSi8MQSYxVZ9pUbGfE7k5pJwAyEtbPXQ7v332Bp', // AXP
  'BArimz1PcKZr8PcPh3tcZ2dg4S7FJLk3cw6R5F8GsHKg', // BA
  'BABANGA4JE7Kkam4nTrALAwAVgsNJUuFJnnkF7S16BZp', // BABA
  'BBosJLw8ZzoATiEyywiifx7AgmrD2Cm3XjFWbhbRhChy', // BB
  'BEBVfXZ8uCxRBuunEbW9wcq9r7W9ySNo14oJBJkDgpZx', // BE
  'BKNG3kewvECEGpwqzawVQU8eRGE7r3Wgc3ZbC5bUcpdJ', // BKNG
  'BLKKYfF41c6xRPrtX1rdYbxLE1xxEdZUnxQsB5hcZ8Nf', // BLK
  'BoTx8y9ynfdxf5ZjWtCoBVkff52qKA82ysaLU8ZM6d8T', // BOT
  'BRKyxuqqxN4ZdGZ5JfQeP4uUCovKy71zqhLDFC3JXFNk', // BRK.B
  'BRVaZKg6J9iF2BEsdpsxJ9NyvN9PPxPZuoQUX2v8qqkk', // BROS
  'BULL151gUXcFV5wXEUqu9Am2L7Qt4bTJRLRuAUjkcspC', // BULL
  'BXj33ptJYSV1KiBLcVUR3RW61jKaM6A6rX3v2FnQazbu', // BX
  'Coff5nQBSTwhEP7ASYtyWrWvLNkyniBb8uHUBp2CSX3f', // C
  'CATEfhKpcvMD5ucWvDE6Ki57BMZsaiQTK9EtrWwEmtPa', // CAT
  'CBRSFBbQPpp77NpMcwbTN6fhBHmZM94oFLJvruytw4Fi', // CBRS
  'CEGcqNCttY9RStDXh8z3UVg8LS8EqQpoepDaiX7tqTLD', // CEG
  'CHWYHz2zfKajomqPV9it26n7vu7AgZZfqGHXCWtGWuJg', // CHWY
  'Cix4JuEZUyHrzEN3P37xhcUYA6TUBJFCwCEWrKx7mJBd', // CIEN
  'CMGi497VQA9RiHVWpQi5B847vN8RLaEwcMhB5kEUhkAQ', // CMG
  'CoHRpXjDRHiZ1EJKi6z5ugwpF8tcoCdWfdtMYgXGcR5X', // COHR
  'CoiNzDC8qN2NiBy4ExBPHyVRFNq8J3Pvubq4HurSiVNq', // COIN
  'C9yRvj4HV9nWFnC3wv83dtnoWzK8j7o7tUBYx86g2i4i', // COP
  'CzLTZppPdZtTjyq3WGpHLstoc3GLhu7zH5Zg6xUa6Gv5', // COPX
  'CZEB3WNZuF2Yz1z2H81RcCk8T7fsw82KB33zqamASVsg', // COST
  'CRCL4kkDNmBCRjfrKJGqSnx7UsboEnjFpTTEvs5KmNmi', // CRCL
  'CRDaBBjz1Mo3nybiB6TXVtPHZDqbfRUjTa9mEiKa1PLs', // CRDO
  'CRMuPKXij2Qnw9zUrEq3T12vPZAZzphYBaZ1Tn8Nbj6T', // CRM
  'CRWDjExP1yadeAjUQSUMP1FS3Gd6MbdKK7pNmUhjDihC', // CRWD
  'CRWVJeR2yEZuDUKYfGuKCHvLz8ywn4LGvovHfy5WiFmi', // CRWV
  'CSCVFid86bhcdccpMUm1rFd7fyRaujxyTxgiDcLWUU5o', // CSCO
  'CVNA4766vEXGpXeo7ULFQHbYPBDzaUqgMFKJ8qwsSPob', // CVNA
  'CVXU8f5BQ9k6TUR1v7Sxp7PTiGHFADXPqd7SkSPEzToX', // CVX
  'CYPHuMmCL1GxJWa2tsPhLKykC7GrHJTCHwbXD4g5uawK', // CYPH
  'DASHrA2rpN1B3Wy4ydFyZg3YBBSQvMSDXuNCpGV7cB1N', // DASH
  'DDjmFXyk9jANEjJ9hdz7DmvN2guzPL8MqBF2vYbyDFZ6', // DDOG
  'DEUBdzpHpXx7fTgQxBX2KPCyrEJuuYNH7asH6TyQSRh1', // DE
  'DELL2aRKQz7DMq5DrKLtkn47ZCnbxXPZXrSGbkmd13wy', // DELL
  'DHRy6QU6B3CthU9NAjTNtmV7pvuis3eF3TcKAze2YN2t', // DHR
  'DfEtcVhiUZm5J3GySZjsZkkTMj79HdR18jxGiF7DvMP', // DIS
  'DJTu7vi8norVzdVAffgvb39VP7wjKeTsgaMBJrzfxvoF', // DJT
  'DKNGQFNGQmoBdXSRGKJ8tTu7uPDasw5JDcfMmWniNfow', // DKNG
  'DNUTsCvKbKwu2RM72cUuW3TD9YpzArzACcqYQssjPLSk', // DNUT
  'DRAMjSWR7HRfJKjRkvQWYL2bcaejaVhuxEcjf4pAY4Cw', // DRAM
  'EWY4owSJYMpwN33qGDu5gGxpkQkpMJu8ZUsQJaNZG5dv', // EWY
  'EWZzCki1igp2y73UyUM4RCG4QUVMQAtnrQUVNaDHzDxJ', // EWZ
  'FCXxXkNX4Q7yDvjvV2Xwd6Lq26mPimsFeX98r96yoZFd', // FCX
  'FLWSojG1gB5VStYR3Sb4nQFRt43UBYkqih1j2CpVLqgd', // FLWS
  'FLYRq3en8r2Z69gN3KyAnDrvnitEJNkwPYY7favinHeD', // FLY
  'FTNT4FzVP6ySTfLso1D6tCEPM3PHPES68iKKLiKGvWSL', // FTNT
  'FWDtiB5fXHdVAewPqvHPL2dh4aBC1C6GacQbePoQXKjz', // FWDI
  'GECH7BHzWQ6Rdaa2pDMwSP5XfVEiJCF7CqVBBn2ozTor', // GE
  'GEV2M2MUfmG3ZCsaccxsqfgn6mFev29GyVyhoPmUF9ty', // GEV
  'G1NXdieto2KxanUZrWRkaXUM83nELJNLQtipixmvXSty', // GILD
  'GMETpjLMbTGTcJVhnxQLv1kxje2E7ZMR9Hnziu5Mt7oo', // GME
  'GooGLMvZtJZXHdNZy95RUrAMCCKxV6ghK3qE5ddBgVm5', // GOOGL
  'GPRR2u6NS5yBQHWGauoJ9HXgjrTH8dDsrBfTV5zAYvDH', // GPRO
  'GRNDYDpqwpCm6jVxpbh4xT5AM4r3p391qYsKTHqgaET2', // GRND
  'GSsLRfhxVypZx9GNxs9CaFpeGFrWEnzTdtLQm1ifCTW9', // GS
  'HDH55GJYS5qJaUJxkYz1Qh6L768AEjYbKRYq3dmKBhj4', // HD
  'HiMSSzzwkZkrXJ4PGVJRdtfLaANeAztjjcgk5Dxe7Lwx', // HIMS
  'HLTaFahhasRXxYGmt6Jsh7uxGF2NP1D6SJwq95egKLe8', // HLT
  'HooDYv5RewLRiMLnEVq3VJqdqxhuE6c5eYvqejMC3e9A', // HOOD
  'HPErCtPmXfuqxevdqAM1WekpKCvRzwVPWrTcxMAwCShG', // HPE
  'HTZsLG4zqaNvWMwXSLHH3GG5KyJpKwpBRsKVdMG6hvzP', // HTZ
  'BKRXeGXRregkRdqngccFwfDxhk79fP4G9DDTfBywKMFh', // IBKR
  'BMKdM4yUxX12moFqVk195k7coMbaybd4RUKCUdm7D1Sk', // IBM
  'iNTCy1qTsUEZQe3DSocLz1ZXXai34Gdw8THQh5rxFaF', // INTC
  'NQ5hSuXQZrbnrwcDVk2qN73njjd3E3v3badYHnj5thF', // IONQ
  'RENzhrJQgmAnfcLhU1U5XwAMc6TC15UA6jCbPBaasnj', // IREN
  'SRGVvrNSz2r7ZiWkdfHFQnuoGJNSPqeHJHVvjUNeTix', // ISRG
  'JNJg1znKdF712Phe7L7z52AATAvEjEytBdN2w8Lnh1Y', // JNJ
  'JPM587siYyvY6uPonGQh98e8mYpBn9hmhYJgZgcHoXd', // JPM
  'KLACAvKJ9h4sYHAjVU3T6GQYobb2MGGkwq5bxRPE2Rp', // KLAC
  'KkAjEZDUyr8DY7tyWt4bcZDgGa53m9R2zdEh18P7Jb3', // KO
  'LmYGrbq7E5NWGKwPv2h2acCPNVfdHsDQwNNCaamMVDq', // LIN
  'LXbw9zC8bc9QB4ZX6bingMLQySoYaFS1fhXaYtmfRsA', // LITE
  'LLYuwZ33keFihgwoxXsBawy31AiRFLFSva32TYq5TvD', // LLY
  'LMT3i1BHgixFqPUgcyteJhnEz2dpy9i3cYy4pi9BoeV', // LMT
  'LNG9hfuAFWjhaxK2AH4Vu6a6hWB3xRT9EX9VnLZqTCo', // LNG
  'LRCXrNs8Sg1x3y3CqauV9b2oqNwBmE3ux1SbonHrDRF', // LRCX
  'LULUmT9VMttkfAJE236LXJcYJ2tTP7nunrSWR5G1BdS', // LULU
  'LUV9GB51PNZNRyzzyYK3rtqFfvDvWtRiXZ34wVq2HrX', // LUV
  'MAmmpuFSY2QkdyFFe8YJmZ1rtJTYVx4B3cNCFxsPo2w', // MA
  'MCDs354gYmhEm6RzQHpNAvEEFiN6Z5XAEqRshu4QbeU', // MCD
  'MELAdc1cePwWaHy8BVbJFhJhLibMchzuLXk33K8V74j', // MELI
  'METAaH6MMZZgy2CTEJq3QdNi7AFVTV3NxHFBfFgLEDd', // META
  'MGMuubtUEirmkhfEQdmGUh4pr7HuUdMWcZXFtpPbVJD', // MGM
  'MNSTy46haEN7sEaeXAWBXG6zHaRikCvqf3krAEDzxr2', // MNST
  'MzfS4jCbihsjBBXktuNNT8HvvE5ZujSTRHuCZNtfpZV', // MO
  'MPWRuECCJp5LniCWpEWvDNu4H17Z7Hj7cbfF5m4MbDG', // MPWR
  'MRKnuF8xQHCffXJF1ps3iuuSXTt29c8oSEGwR9FpjEU', // MRK
  'MRNAzXzhNcaEXJPibHEn8cd4vyekCDiivTyEwswLUCT', // MRNA
  'MRVLSjkR2ceUBukujaD3xCyHP1H3B2SzpsNTZF546jo', // MRVL
  'MSZ5LmnjeSzCFZsXMsiy7RPDYc376vrcZR38BUTkbvc', // MS
  'MSFThX899B1DddH5jkyMpdArWXzP85VXLYDrbGGcRJM', // MSFT
  'MSTRdWXMeZxdE8osAQy3fA4rvTY5rgummDSMEx6U7Nz', // MSTR
  'MUxEsUKSMACyw5fZf68wxf5FLnZVhtU9CwH8uNNGay1', // MU
  'NBiSF3UaVUFtRzHwAfxyHsBCAZWGEKnMpewAE4oh7BG', // NBIS
  'NEMjzgx5ciRu5J3d7WcpPEpAAKXQNKaCwSyukPCcQs4', // NEM
  'NETqruv6aqCknkyHpuMCBiBM3kxkhTEMPqhqNNUWFUe', // NET
  'NFLX7qV57zuVxCoHy3s1jiGZyALraLNwttbxdvmYJLJ', // NFLX
  'NKEda5nHhNGgjrE9nDdMvaEmkmJ96qqxzBVZEcKmjSg', // NKE
  'N7Q5fYX7YRnDQksfdBKnoUb3awm92n7QNAD35X3Rq1X', // NOK
  'NrMZTkJA9fZYFZeipSUQ5cNruotesSiJTT17wtjhxCz', // NOW
  'NUD6HURM6jMmn374iHH1ebVbTdPijN4mLzvz4HFoXyf', // NU
  'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv', // NVDA
  'NVodeeBFRSuk4iuRWisGy5kKdK4bqwHVj8tBy4eQHnd', // NVO
  'NXPCCDk7jP2Js56He3ceGpsrXiRwFxR7uh2s3QL3N3E', // NXPI
  'KTAceunndJRvBDEhw3DiwJmZN52rPX7C63RmrD5wpr6', // OKTA
  'oPNWKYTYJyEs2RbpjUXfCTxrNtiTjTcz3ipvUvBBAH2', // OPNW
  'RCLiduhSAkYT5xZAbsx4Bsc9dN46cCG2w1HAEjjA4XT', // ORCL
  'PANWLJWX6gJ9vbKTvSRZ9j9NPnQgNiCvMsNW6WDQaNb', // PANW
  'PDDRMSDjTn8qyW2yeB2ZSstEMNUGJ6emdQxp7F1Fh92', // PDD
  'PFER6ENqP8r8NF3CqVt4mFowxsin3V5MLidBNQFCC3x', // PFE
  'PGdCducWZnA6B8njfhpK829M2GAtdpyHLtmnSwDEVEB', // PG
  'PLTRu9F7TDWqMePPuRSopGFm2tQbrYtiJsFpHQJjafF', // PLTR
  'PTNzAfFAB4LvoUQEUUGrFMyUoRLExMYjH6CcfyQfsVP', // PTN
  'PUSAG1stksTcAoK9MjinEHUwAYRJsbovywYCk37m6hy', // PUSA
  'QBTSynMmTa73PJiZkz87vB2SZrS28KFVbmqTb1QXT6S', // QBTS
  'QCtnKv4x6GPQhCUQuS1UxC4hP181LCDRBF73188MjLG', // QCOM
  'QQQvDYxG7g11Rr4rnaJqDddmP9ocH74YhE3mDaG37R9', // QQQ
  'QUBTAD8C9bMU9LvmMNgKPhrmBGbHvxpu6vfWQtThxxw', // QUBT
  'RACEyWiM2ztEZcJx2AHXU2eWjhxU57x3vXn92b39dLD', // RACE
  'RBLXDGRD64AtRamHMFVcjqne3Ar7NLWtFtYNtsrf1cE', // RBLX
  'RDDTGbhHwVXfyCvQMXzzowKjf5qrYBZAnehoXW83ooh', // RDDT
  'RGTnDGVT1ArWGARdc91imv7vWLmwDHm7Cd3CMaE8toc', // RGTI
  'RUKx7nBgm94pwRPbVm99xYVdcTDTUyGs8Cw3VSYQXHf', // RIOT
  'RcZmt84VMJv9bDhKqmw1uWDahYrUT468VwAChTnfD8p', // RIVN
  'RKLBnAXGqv31iZomqsuAWkQm1aqC7JwwvbCfzGdqAhz', // RKLB
  'RTX6nQJSxdgCzmtUGMvK9is32e72yWnpL64os3akquV', // RTX
  'RUMsPfFZFnN1ZmGANwP7FNMJMjKH4m9RiMePrtVtLe7', // RUM
  'SBUXW9ENmLyWzihyLhUKnMbB1e7VvKPbphMiRFd57HQ', // SBUX
  'SCHHJ3jRdSjeFEVAaLrnYdx3Brphn92Ys7z1qkiCtPX', // SCHH
  'SH55hfaipFAbwT42nQYhRoM5o5t61QpkmJ6p62vXB3m', // SHOP
  'SKHYhSjuRWHgikq8eRKbtBbpABgJSkd7ytQV14i9EQ3', // SKHY
  'SMCS8aokEhXZwz8KH1K2XAos7C4cn21eS6XTMhrYokz', // SMCI
  'SNAPcESrvnH8yUdgeMF6xm1hym9b6hW6s8YeqeHdZFz', // SNAP
  'SNDKbwMUQvZhnLnxLduradgLHG5KrPuKwpnrkkGRhfH', // SNDK
  'SNfgYznvRyg5ZpbVUedbtuunXNH6S8ZqnT7mtSpyWBQ', // SNOW
  'SNPSe4KwWBiWjTrrcyDicvcgv9byzMSgezCb2cmEDKq', // SNPS
  'StRuUEQNAzj58atZ6sFu1KdPfJfmFBYvtDHh4QyQQKC', // SOFI
  'SPCXxcqXj6e5dJDVNovHN8744zkbhM2bYudU45BimGb', // SPCX
  'SPHRp8cZaSQBTp1KMNP4V1X821SXhXWt4Q2yLdyHzju', // SPHR
  'SPcu3qgqvbdV3x1CCM8kYp1gnSVTsrqyAYUAndhQwGw', // SPOT
  'SPYBo66VJPFjh1pXMb9Le53kDYWTK1zzYVDeVRWtsbi', // SPY
  'SQQQAa3gUxgnqcEsdjPA4RQNQBgB97TnG2hJhk2WaGE', // SQQQ
  'STX7XSiJYcu1psacWLBjdxJrieiMW2uMwB46TRauy97', // STX
  'T48Qsk7MjNGaWXoTmuVSGJXYMmNuwrQ39hvyhw1nyzt', // T
  'TERWTMBnhLcC24sAzbhkexa6frY4FGJyTV2XAs1mSpZ', // TER
  'TJXX9ZB8LPJJ384jr7gDmQxd8TWT8MmvE6dqhobtyK2', // TJX
  'TKVC45Wshi9sjunhyTAyg7xHRVCSHoSe4AebGiFDkDC', // TKO
  'TMRsDh4kiN7LaVpdLhuhZzxkqaLPFbiPTEVs8aqqKMe', // TMO
  'TSLAqBbv4CNCnzWFeB7LmydAyEiNMJtve7DYKLpdK4S', // TSLA
  'TSM2Hiuf7Z9REcwZFQvsBEekBYCYziWBABfFnj6V6gQ', // TSM
  'TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo', // TTWO
  'TXNTEfKYtgfZSEf9uPCXGhsSe4iCqH27Jq5VwCzFLnj', // TXN
  'UBERfYx74rcUzBgr4pFaqgTBaS2AmejqQBX7oQupSFH', // UBER
  'UNH43aWWHQYq8G516u8hMVrH7KgrQ92Mk4vvm6yTfeV', // UNH
  'UPSqUeMHcWbkdg784XuBUEF9DtySSnW9ur5LAVdcuB9', // UPS
  'URARfsinxCRw4JpvQhuT4CxavdZXZEMjv9ZwWmWpwag', // URA
  'USARDXfMvukvAWkhyC8Ymeo1H38zqnf7Q7VbtgJsBAT', // USAR
  'USNv3NkKA27Dh4nsHJDPhW4VoEcTQmjoZyJt2dqdwFu', // USO
  'UVXY4ojmAMTaPwUmrRmcuxWHjMHCbz3BxX2RBMzjYKx', // UVXY
  'VjMYaf4KNiVCZsqEWzEtZBjSjRtVFEdgViewHQsDLnm', // V
  'VLdVo49YFRLPn2YQYi4cKgKAJAnwjkJvse7kvMja7yz', // VLO
  'VRTM8EB4P4MzMSj4BFK96P5BJxUB2b6LhQkPC2DjyCr', // VRT
  'VST744yvWsHsE7oLLj1x6rcogMvC9HiPbEVpaURqdRR', // VST
  'WENAZ2WyPbmgvUcKfQ8hyMDfBQP9bZ65hsZ5KTFrRGZ', // WEN
  'WFCNYPqA96ubSfLeTNWc9H2smZ2UygXS98YDjSLc5ez', // WFC
  'WMTBkVDAn6Ngiq5XRzf1VBF43SkELuz5cSDrcZph18p', // WMT
  'WULFeyfrj1VJKD9HhRTcW8R4g5HefUA11HDEdBv2WxD', // WULF
  'XnM2BArr2rpRJd8LvCt9dobUNUdrhVhjnPFMTPrJy45', // XOM
  'ZMrnzqPBpgZ7j7d2pWDLwZHE5e5v2K26kqbx1Rnw3Mn', // ZM
  // xStocks (21)
  'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp', // AAPL
  'Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg', // AMZN
  'XsgSaSvNSqLTtFuyWPBhK9196Xb9Bbdyjj4fH3cPJGo', // AVGO
  'Xs6B6zawENwAbWVi7w92rjazLuAr5Az59qgWKcNb45x', // BRK.B
  'Xs7ZdzSHLU9ftNJsii5fCeJhoRWSC32SQGzGQtePxNu', // COIN
  'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1', // CRCL
  'Xsv9hRk1z5ystj9MhnA7Lq4vjSsLwzL2nxrwmwtD3re', // GLD
  'Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc', // GME
  'XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN', // GOOGL
  'XsvNBAYkrDRNhA7wPHQfX3ZUXZyZLdnCQDfHZ56bzpg', // HOOD
  'XshPgPdXFRWB8tP1j82rebb2Q9rPgGX37RuqzohmArM', // INTC
  'XsqE9cRRpzxcGKDXj1BJ7Xmg4GRhZoyY1KpmGSxAWT2', // MCD
  'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu', // META
  'XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX', // MSFT
  'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ', // MSTR
  'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh', // NVDA
  'Xs8S1uUs1zvS2p7iwtsG3b6fkhpvmwz4GYU3gWAmWHZ', // QQQ
  'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8', // SPCX
  'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W', // SPY
  'Xs78JED6PFZxWc2wCEPspZW9kL3Se5J7L5TChKgsidH', // STRC
  'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB', // TSLA
])

/** Whether the issuer of this mint is one that freezes tokens by design. */
export function isRegulatedIssuer(mint: string): boolean {
  return REGULATED_STABLECOINS.has(mint) || TOKENIZED_STOCKS.has(mint)
}

/**
 * The issuers' own accounts, by address: the authorities their mints share, read on chain on
 * 2026-12-08 (`getMultipleAccounts`, jsonParsed, every mint above). The provider labels none of
 * them. xStocks' scaled-amount authority is the largest holder of 20 of its 21 stocks (AAPLx
 * 78.5 %, TSLAx 40.2 %); Tether's authority is USDT's 4th. Backpack's per-mint authorities are left
 * out: none of them was among the largest holders.
 */
export const ISSUER_ACCOUNTS: ReadonlyMap<string, string> = new Map([
  ['BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG', 'Circle'], // USDC mint
  ['7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar', 'Circle'], // USDC freeze
  ['Q6XprfkF8RQQKoQVG33xT88H7wi8Uk1B1CC7YAs69Gi', 'Tether'], // USDT mint and freeze
  ['DRXA1H9SjZPyPCEeuAWpfwk8GqVW6dZsKFAtdfpFwApX', 'Paxos'], // PYUSD mint
  ['2apBGMsS6ti9RyF5TwQTDswXBWskiJP2LD4cUEDqYJjk', 'Paxos'], // PYUSD freeze, permanent delegate
  ['2cVYpagTt7ZGc3mmTXBa7fAznUtx5DUu6aCq8uVDaf4a', 'Backpack'], // freeze, permanent delegate (194 mints)
  ['7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj', 'xStocks'], // mint (21 mints)
  ['JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs', 'xStocks'], // freeze, pause
  ['5aMNNLQJwAEeoemTEMkv5NVjqKwvvefRYCQ5Z67HFvEq', 'xStocks'], // permanent delegate, metadata
  ['S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS', 'xStocks'], // scaled amount
])

/**
 * Whether a holder of this mint is a regulated issuer holding its own supply, not a holder in the
 * market. On any other token the same account counts like everyone else: a developer who keeps a
 * mint right and most of the supply is the very risk the top-10 signal is for.
 */
export function isIssuerAccount(mint: string, address: string | null): boolean {
  return address !== null && isRegulatedIssuer(mint) && ISSUER_ACCOUNTS.has(address)
}
