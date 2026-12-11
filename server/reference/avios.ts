// Generated from live seats.aero reward prices (Nov 2026), cross-checked with aviosintelligence.com/zones,
// pointswellmade.co.uk examples and the official Iberia Plus chart. Values flagged `estimated` are extrapolated.
import type { AviosChart, PeakCalendar } from './avios-types.ts';

export const AVIOS_DATA_AS_OF = '2026-11-26';

export const AVIOS_CHARTS: AviosChart[] = [
 {
  "id": "ba",
  "program": "british",
  "source": "british",
  "name": "British Airways Club",
  "shortName": "BA",
  "carriers": [
   "BA",
   "CJ"
  ],
  "hubs": [
   "LHR",
   "LGW",
   "LCY"
  ],
  "connectVia": [
   "LHR"
  ],
  "basis": "sector",
  "cabins": [
   "economy",
   "premium",
   "business",
   "first"
  ],
  "bands": [
   {
    "label": "Band 1",
    "min": 0,
    "max": 650,
    "prices": {
     "economy": {
      "off": 10000,
      "peak": 10750
     },
     "business": {
      "off": 16500,
      "peak": 18000
     }
    }
   },
   {
    "label": "Band 2",
    "min": 651,
    "max": 1150,
    "prices": {
     "economy": {
      "off": 13000,
      "peak": 14000
     },
     "business": {
      "off": 22000,
      "peak": 24500
     }
    }
   },
   {
    "label": "Band 3",
    "min": 1151,
    "max": 2000,
    "prices": {
     "economy": {
      "off": 15000,
      "peak": 16750
     },
     "business": {
      "off": 26750,
      "peak": 30000
     }
    }
   },
   {
    "label": "Band 4",
    "min": 2001,
    "max": 3000,
    "prices": {
     "economy": {
      "off": 24750,
      "peak": 30250
     },
     "premium": {
      "off": 41250,
      "peak": 52250
     },
     "business": {
      "off": 77000,
      "peak": 88000
     },
     "first": {
      "off": 46750
     }
    }
   },
   {
    "label": "Band 5",
    "min": 3001,
    "max": 4000,
    "prices": {
     "economy": {
      "off": 27500,
      "peak": 33000
     },
     "premium": {
      "off": 46750,
      "peak": 66000
     },
     "business": {
      "off": 88000,
      "peak": 99000
     },
     "first": {
      "off": 75000,
      "peak": 88000
     }
    }
   },
   {
    "label": "Band 6",
    "min": 4001,
    "max": 5500,
    "prices": {
     "economy": {
      "off": 33000,
      "peak": 38500
     },
     "premium": {
      "off": 52250,
      "peak": 74250
     },
     "business": {
      "off": 99000,
      "peak": 110000
     },
     "first": {
      "off": 93500,
      "peak": 110000
     }
    }
   },
   {
    "label": "Band 7",
    "min": 5501,
    "max": 6500,
    "prices": {
     "economy": {
      "off": 38500,
      "peak": 44000
     },
     "premium": {
      "off": 55000,
      "peak": 85250
     },
     "business": {
      "off": 110000,
      "peak": 121000
     },
     "first": {
      "off": 112250
     }
    }
   },
   {
    "label": "Band 8",
    "min": 6501,
    "max": 7500,
    "prices": {
     "economy": {
      "off": 44000,
      "peak": 49500
     },
     "premium": {
      "off": 60500,
      "peak": 88000
     },
     "business": {
      "off": 121000,
      "peak": 132000
     },
     "first": {
      "off": 131000
     }
    }
   },
   {
    "label": "Band 9",
    "min": 7501,
    "max": null,
    "prices": {
     "economy": {
      "off": 55000,
      "peak": 60500
     },
     "premium": {
      "off": 88000
     },
     "business": {
      "off": 159500,
      "peak": 170500
     },
     "first": {
      "off": 187000
     }
    },
    "estimated": true
   }
  ],
  "overrides": {
   "CAI": "Band 3",
   "CPT": "Band 6",
   "JNB": "Band 6",
   "MEX": "Band 6"
  },
  "calendar": "ba",
  "freeConnection": {
   "countries": [
    "GB"
   ],
   "minLongHaulMiles": 2001
  },
  "notes": [
   "Each flight is priced on its own distance; connections add up.",
   "Lowest-Avios option shown (BA also sells higher-Avios/lower-cash combinations).",
   "UK domestic connections are included free with a long-haul flight.",
   "Band 4 is short-haul priced for Europe, North Africa and Middle East points such as Cairo.",
   "Prices observed on live seats.aero availability (Nov 2026) and cross-checked with aviosintelligence.com."
  ],
  "currency": "GBP",
  "website": "https://www.britishairways.com/travel/redeem/execclub/",
  "color": "#2563eb"
 },
 {
  "id": "ba-partner",
  "program": "british",
  "source": "british",
  "name": "British Airways – partner flights",
  "shortName": "BA partners",
  "carriers": [
   "AA",
   "AS",
   "AY",
   "CX",
   "FJ",
   "HA",
   "IB",
   "JL",
   "MH",
   "QF",
   "QR",
   "RJ",
   "UL",
   "AT",
   "WY"
  ],
  "partner": true,
  "hubs": [],
  "connectVia": [],
  "basis": "sector",
  "cabins": [
   "economy",
   "premium",
   "business",
   "first"
  ],
  "bands": [
   {
    "label": "Band 1",
    "min": 0,
    "max": 650,
    "prices": {
     "economy": {
      "off": 13500
     },
     "business": {
      "off": 26500
     }
    }
   },
   {
    "label": "Band 2",
    "min": 651,
    "max": 1150,
    "prices": {
     "economy": {
      "off": 18000
     },
     "business": {
      "off": 35500
     }
    }
   },
   {
    "label": "Band 3",
    "min": 1151,
    "max": 2000,
    "prices": {
     "economy": {
      "off": 16000
     },
     "business": {
      "off": 34500
     }
    }
   },
   {
    "label": "Band 5",
    "min": 3001,
    "max": 4000,
    "prices": {
     "economy": {
      "off": 23000
     },
     "premium": {
      "off": 45500
     },
     "business": {
      "off": 68500
     },
     "first": {
      "off": 91000
     }
    }
   },
   {
    "label": "Band 6",
    "min": 4001,
    "max": 5500,
    "prices": {
     "economy": {
      "off": 28500
     },
     "premium": {
      "off": 57000
     },
     "business": {
      "off": 85000
     }
    }
   },
   {
    "label": "Band 7",
    "min": 5501,
    "max": 6500,
    "prices": {
     "economy": {
      "off": 34500
     },
     "premium": {
      "off": 68500
     },
     "business": {
      "off": 102500
     }
    }
   },
   {
    "label": "Band 8",
    "min": 6501,
    "max": null,
    "prices": {
     "economy": {
      "off": 40000
     },
     "premium": {
      "off": 80500
     }
    }
   }
  ],
  "notes": [
   "Partner flights (American, Japan Airlines, Qantas…) have no peak/off-peak split.",
   "Bands without observed prices are left blank.",
   "Prices observed on live seats.aero availability (Nov 2026) and cross-checked with aviosintelligence.com."
  ],
  "currency": "GBP",
  "color": "#64748b"
 },
 {
  "id": "ib",
  "program": "iberia",
  "source": "iberia",
  "name": "Iberia Club",
  "shortName": "Iberia",
  "carriers": [
   "I2",
   "IB",
   "YW"
  ],
  "hubs": [
   "MAD"
  ],
  "connectVia": [
   "MAD"
  ],
  "basis": "sector",
  "cabins": [
   "economy",
   "premium",
   "business"
  ],
  "bands": [
   {
    "label": "Band 1",
    "min": 0,
    "max": 650,
    "prices": {
     "economy": {
      "off": 3500,
      "peak": 4750
     },
     "business": {
      "off": 9750,
      "peak": 11500
     }
    },
    "alt": {
     "economy": {
      "off": 7000,
      "peak": 8750
     }
    },
    "upgrades": {
     "business": {
      "economy": {
       "off": 6250,
       "peak": 6750
      }
     }
    }
   },
   {
    "label": "Band 2",
    "min": 651,
    "max": 1150,
    "prices": {
     "economy": {
      "off": 6500,
      "peak": 8000
     },
     "business": {
      "off": 16500,
      "peak": 18250
     }
    },
    "alt": {
     "economy": {
      "off": 12500,
      "peak": 14000
     }
    },
    "upgrades": {
     "business": {
      "economy": {
       "off": 10000,
       "peak": 10250
      }
     }
    }
   },
   {
    "label": "Band 3",
    "min": 1151,
    "max": 2000,
    "prices": {
     "economy": {
      "off": 9500,
      "peak": 10750
     },
     "business": {
      "off": 22000,
      "peak": 24000
     }
    },
    "alt": {
     "economy": {
      "off": 16000,
      "peak": 18750
     }
    },
    "upgrades": {
     "business": {
      "economy": {
       "off": 12500,
       "peak": 13250
      }
     }
    }
   },
   {
    "label": "Band 4",
    "min": 2001,
    "max": 3000,
    "prices": {
     "economy": {
      "off": 10500,
      "peak": 12000
     },
     "business": {
      "off": 23000,
      "peak": 31000
     }
    },
    "alt": {
     "economy": {
      "off": 17000,
      "peak": 20750
     }
    },
    "upgrades": {
     "business": {
      "economy": {
       "off": 12500,
       "peak": 19000
      }
     }
    }
   },
   {
    "label": "Band 5",
    "min": 3001,
    "max": 4000,
    "prices": {
     "economy": {
      "off": 16000,
      "peak": 19500
     },
     "premium": {
      "off": 29500,
      "peak": 40250
     },
     "business": {
      "off": 40500,
      "peak": 59000
     }
    },
    "alt": {
     "economy": {
      "off": 25000,
      "peak": 31500
     }
    },
    "upgrades": {
     "premium": {
      "economy": {
       "off": 13500,
       "peak": 20750
      }
     },
     "business": {
      "economy": {
       "off": 24500,
       "peak": 39500
      },
      "premium": {
       "off": 11000,
       "peak": 18750
      }
     }
    }
   },
   {
    "label": "Band 6",
    "min": 4001,
    "max": 5500,
    "prices": {
     "economy": {
      "off": 20000,
      "peak": 24250
     },
     "premium": {
      "off": 36750,
      "peak": 50500
     },
     "business": {
      "off": 50500,
      "peak": 74000
     }
    },
    "alt": {
     "economy": {
      "off": 31250,
      "peak": 39000
     }
    },
    "upgrades": {
     "premium": {
      "economy": {
       "off": 16750,
       "peak": 26250
      }
     },
     "business": {
      "economy": {
       "off": 30500,
       "peak": 49750
      },
      "premium": {
       "off": 13750,
       "peak": 23500
      }
     }
    }
   },
   {
    "label": "Band 7",
    "min": 5501,
    "max": 6500,
    "prices": {
     "economy": {
      "off": 24000,
      "peak": 29250
     },
     "premium": {
      "off": 44000,
      "peak": 60500
     },
     "business": {
      "off": 60500,
      "peak": 88500
     }
    },
    "alt": {
     "economy": {
      "off": 37250,
      "peak": 46500
     }
    },
    "upgrades": {
     "premium": {
      "economy": {
       "off": 20000,
       "peak": 31250
      }
     },
     "business": {
      "economy": {
       "off": 36500,
       "peak": 59250
      },
      "premium": {
       "off": 16500,
       "peak": 28000
      }
     }
    }
   },
   {
    "label": "Band 8",
    "min": 6501,
    "max": 7000,
    "prices": {
     "economy": {
      "off": 28250,
      "peak": 34250
     },
     "premium": {
      "off": 51000,
      "peak": 70500
     },
     "business": {
      "off": 70500,
      "peak": 103500
     }
    },
    "alt": {
     "economy": {
      "off": 42750,
      "peak": 54000
     }
    },
    "upgrades": {
     "premium": {
      "economy": {
       "off": 22750,
       "peak": 36250
      }
     },
     "business": {
      "economy": {
       "off": 42250,
       "peak": 69250
      },
      "premium": {
       "off": 19500,
       "peak": 33000
      }
     }
    }
   },
   {
    "label": "Band 9",
    "min": 7001,
    "max": null,
    "prices": {
     "economy": {
      "off": 41000,
      "peak": 49250
     },
     "premium": {
      "off": 71000,
      "peak": 97000
     },
     "business": {
      "off": 97000,
      "peak": 140000
     }
    },
    "alt": {
     "economy": {
      "off": 60000,
      "peak": 75000
     }
    },
    "upgrades": {
     "premium": {
      "economy": {
       "off": 30000,
       "peak": 47750
      }
     },
     "business": {
      "economy": {
       "off": 56000,
       "peak": 90750
      },
      "premium": {
       "off": 26000,
       "peak": 43000
      }
     }
    }
   }
  ],
  "overrides": {
   "DME": "Band 3",
   "GYE": "Band 6",
   "LAX": "Band 6",
   "LIM": "Band 6",
   "MEX": "Band 6",
   "ORD": "Band 5",
   "ORY": "Band 2",
   "PVG": "Band 8",
   "SCL": "Band 7",
   "SVO": "Band 3",
   "VKO": "Band 3"
  },
  "calendar": "ib",
  "routes": {
   "BCN-MAD": {
    "label": "Puente Aéreo",
    "prices": {
     "economy": {
      "off": 6250,
      "peak": 6250
     },
     "business": {
      "off": 13500,
      "peak": 13500
     }
    }
   }
  },
  "notes": [
   "Each flight is priced on its own distance; connections via Madrid add up. A return costs twice a one-way.",
   "Economy has two fares: Basic (shown) and Comfort, which adds flexibility. Premium economy and business are Comfort only.",
   "Madrid–Barcelona shuttle (Puente Aéreo) has a fixed price and no Basic fare.",
   "Paid Iberia tickets in Y, B, H (economy) or W (premium economy) can be upgraded with Avios, priced per flight.",
   "Applies to flights operated by Iberia, Iberia Express and Air Nostrum. Itineraries with other airlines (except BA and Vueling) use the oneworld chart.",
   "Matches the official Iberia Plus award chart (Nov 2026)."
  ],
  "currency": "EUR",
  "website": "https://www.iberia.com/",
  "color": "#dc2626",
  "altFare": {
   "label": "Comfort",
   "base": "Basic"
  }
 },
 {
  "id": "ib-oneworld",
  "program": "iberia",
  "source": "iberia",
  "name": "Iberia – oneworld partner flights",
  "shortName": "Iberia oneworld",
  "carriers": [
   "AA",
   "AS",
   "AY",
   "BA",
   "CX",
   "FJ",
   "HA",
   "JL",
   "MH",
   "QF",
   "QR",
   "RJ",
   "UL",
   "AT",
   "WY"
  ],
  "partner": true,
  "hubs": [],
  "connectVia": [],
  "basis": "sector",
  "cabins": [
   "economy",
   "premium",
   "business",
   "first"
  ],
  "bands": [
   {
    "label": "Band 1",
    "min": 0,
    "max": 650,
    "prices": {
     "economy": {
      "off": 6000
     },
     "premium": {
      "off": 9000
     },
     "business": {
      "off": 12500
     },
     "first": {
      "off": 24000
     }
    }
   },
   {
    "label": "Band 2",
    "min": 651,
    "max": 1151,
    "prices": {
     "economy": {
      "off": 9000
     },
     "premium": {
      "off": 12500
     },
     "business": {
      "off": 16500
     },
     "first": {
      "off": 33000
     }
    }
   },
   {
    "label": "Band 3",
    "min": 1152,
    "max": 2000,
    "prices": {
     "economy": {
      "off": 11000
     },
     "premium": {
      "off": 16500
     },
     "business": {
      "off": 22000
     },
     "first": {
      "off": 44000
     }
    }
   },
   {
    "label": "Band 4",
    "min": 2001,
    "max": 3000,
    "prices": {
     "economy": {
      "off": 13000
     },
     "premium": {
      "off": 25750
     },
     "business": {
      "off": 38750
     },
     "first": {
      "off": 51500
     }
    }
   },
   {
    "label": "Band 5",
    "min": 3001,
    "max": 4000,
    "prices": {
     "economy": {
      "off": 20750
     },
     "premium": {
      "off": 41250
     },
     "business": {
      "off": 62000
     },
     "first": {
      "off": 82500
     }
    }
   },
   {
    "label": "Band 6",
    "min": 4001,
    "max": 5500,
    "prices": {
     "economy": {
      "off": 25750
     },
     "premium": {
      "off": 51500
     },
     "business": {
      "off": 77250
     },
     "first": {
      "off": 103000
     }
    }
   },
   {
    "label": "Band 7",
    "min": 5501,
    "max": 6500,
    "prices": {
     "economy": {
      "off": 31000
     },
     "premium": {
      "off": 62000
     },
     "business": {
      "off": 92750
     },
     "first": {
      "off": 123750
     }
    }
   },
   {
    "label": "Band 8",
    "min": 6501,
    "max": 7000,
    "prices": {
     "economy": {
      "off": 36250
     },
     "premium": {
      "off": 72250
     },
     "business": {
      "off": 108250
     },
     "first": {
      "off": 144250
     }
    }
   },
   {
    "label": "Band 9",
    "min": 7001,
    "max": null,
    "prices": {
     "economy": {
      "off": 51500
     },
     "premium": {
      "off": 103000
     },
     "business": {
      "off": 154500
     },
     "first": {
      "off": 206000
     }
    }
   }
  ],
  "notes": [
   "Published Iberia chart for flights on other oneworld airlines; no peak pricing."
  ],
  "currency": "EUR",
  "color": "#f97316"
 },
 {
  "id": "qr",
  "program": "qatar",
  "source": "qatar",
  "name": "Qatar Airways Privilege Club",
  "shortName": "Qatar",
  "carriers": [
   "QR"
  ],
  "hubs": [
   "DOH"
  ],
  "connectVia": [
   "DOH"
  ],
  "basis": "journey",
  "cabins": [
   "economy",
   "business",
   "first"
  ],
  "bands": [
   {
    "label": "Band 1",
    "min": 0,
    "max": 650,
    "prices": {
     "economy": {
      "off": 7000,
      "peak": 8000
     },
     "business": {
      "off": 14000,
      "peak": 17500
     },
     "first": {
      "off": 21000,
      "peak": 27500
     }
    }
   },
   {
    "label": "Band 2",
    "min": 651,
    "max": 1500,
    "prices": {
     "economy": {
      "off": 13000,
      "peak": 15000
     },
     "business": {
      "off": 26000,
      "peak": 32500
     },
     "first": {
      "off": 39000
     }
    }
   },
   {
    "label": "Band 3",
    "min": 1501,
    "max": 2200,
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 19500
     },
     "business": {
      "off": 35000,
      "peak": 44000
     },
     "first": {
      "off": 52500
     }
    }
   },
   {
    "label": "Band 4",
    "min": 2201,
    "max": 3000,
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   {
    "label": "Band 5",
    "min": 3001,
    "max": 4000,
    "prices": {
     "economy": {
      "off": 22500,
      "peak": 27000
     },
     "business": {
      "off": 45000,
      "peak": 54000
     }
    }
   },
   {
    "label": "Band 6",
    "min": 4001,
    "max": 5000,
    "prices": {
     "economy": {
      "off": 27500,
      "peak": 33000
     },
     "business": {
      "off": 55000,
      "peak": 66000
     }
    }
   },
   {
    "label": "Band 7",
    "min": 5001,
    "max": 6000,
    "prices": {
     "economy": {
      "off": 32500,
      "peak": 39000
     },
     "business": {
      "off": 65000,
      "peak": 78000
     }
    }
   },
   {
    "label": "Band 8",
    "min": 6001,
    "max": 8000,
    "prices": {
     "economy": {
      "off": 37500,
      "peak": 45000
     },
     "business": {
      "off": 75000,
      "peak": 90000
     }
    }
   },
   {
    "label": "Band 9",
    "min": 8001,
    "max": 9000,
    "prices": {
     "economy": {
      "off": 40000,
      "peak": 48000
     },
     "business": {
      "off": 80000,
      "peak": 96000
     }
    }
   },
   {
    "label": "Band 10",
    "min": 9001,
    "max": 10000,
    "prices": {
     "economy": {
      "off": 42500,
      "peak": 51000
     },
     "business": {
      "off": 85000,
      "peak": 102000
     }
    },
    "estimated": true
   },
   {
    "label": "Band 11",
    "min": 10001,
    "max": 11000,
    "prices": {
     "economy": {
      "off": 45000,
      "peak": 54000
     },
     "business": {
      "off": 90000,
      "peak": 108000
     }
    },
    "estimated": true
   },
   {
    "label": "Band 12",
    "min": 11001,
    "max": null,
    "prices": {
     "economy": {
      "off": 50000,
      "peak": 60000
     },
     "business": {
      "off": 100000,
      "peak": 120000
     }
    },
    "estimated": true
   }
  ],
  "routes": {
   "ABV-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 22500,
      "peak": 26000
     },
     "business": {
      "off": 45000,
      "peak": 56500
     }
    }
   },
   "ADL-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     },
     "business": {
      "off": 70000,
      "peak": 84000
     }
    }
   },
   "AGP-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "AKL-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     },
     "business": {
      "off": 70000,
      "peak": 84000
     }
    }
   },
   "AMM-DOH": {
    "label": "Doha route",
    "prices": {
     "first": {
      "off": 39000,
      "peak": 50500
     }
    }
   },
   "AMS-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "ATL-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "ATQ-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 15000,
      "peak": 17500
     },
     "business": {
      "off": 32500,
      "peak": 40500
     }
    }
   },
   "BCN-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "BEY-DOH": {
    "label": "Doha route",
    "prices": {
     "first": {
      "off": 39000,
      "peak": 50500
     }
    }
   },
   "BHX-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "BKK-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 25000,
      "peak": 30000
     }
    }
   },
   "BNE-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     },
     "business": {
      "off": 70000,
      "peak": 84000
     }
    }
   },
   "BOS-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "BRU-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "CAI-DOH": {
    "label": "Doha route",
    "prices": {
     "first": {
      "off": 39000,
      "peak": 50500
     }
    }
   },
   "CAN-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 30000,
      "peak": 36000
     }
    }
   },
   "CCJ-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 20000,
      "peak": 22500
     }
    }
   },
   "CCU-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 20000,
      "peak": 23000
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "CDG-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 51500
     }
    }
   },
   "CGK-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 36000,
      "peak": 43000
     },
     "business": {
      "off": 60000,
      "peak": 75000
     }
    }
   },
   "CKG-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 30000,
      "peak": 36000
     },
     "business": {
      "off": 62500,
      "peak": 75000
     }
    }
   },
   "CMB-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 20000,
      "peak": 23000
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "CPT-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 22500,
      "peak": 26000
     },
     "business": {
      "off": 45000,
      "peak": 56500
     }
    }
   },
   "CRK-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 36000,
      "peak": 43000
     },
     "business": {
      "off": 60000,
      "peak": 72000
     }
    }
   },
   "DAC-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "DAM-DOH": {
    "label": "Doha route",
    "prices": {
     "first": {
      "off": 39000,
      "peak": 50500
     }
    }
   },
   "DAR-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "DEL-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 26000,
      "peak": 29000
     },
     "business": {
      "off": 32500,
      "peak": 41000
     }
    }
   },
   "DFW-DOH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-DPS": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 30000,
      "peak": 36000
     },
     "business": {
      "off": 60000,
      "peak": 72000
     }
    }
   },
   "DOH-DUB": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "DOH-EBB": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     }
    }
   },
   "DOH-EBL": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 7000,
      "peak": 8000
     },
     "business": {
      "off": 14000,
      "peak": 17500
     }
    }
   },
   "DOH-EDI": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "DOH-EVN": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 19500
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "DOH-GOX": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 15000,
      "peak": 16500
     },
     "business": {
      "off": 32500,
      "peak": 41000
     }
    }
   },
   "DOH-GYD": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 19500
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "DOH-HAN": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 25000,
      "peak": 30000
     },
     "business": {
      "off": 50000,
      "peak": 62500
     }
    }
   },
   "DOH-HGH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 36000,
      "peak": 43000
     }
    }
   },
   "DOH-HKG": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 25000,
      "peak": 30000
     }
    }
   },
   "DOH-HKT": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 30000,
      "peak": 36000
     },
     "business": {
      "off": 62500,
      "peak": 75000
     }
    }
   },
   "DOH-HND": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 30000,
      "peak": 36000
     }
    }
   },
   "DOH-IAD": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-IAH": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-ICN": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 36000,
      "peak": 43000
     }
    }
   },
   "DOH-ISB": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 15000,
      "peak": 17500
     }
    }
   },
   "DOH-JED": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 7000,
      "peak": 8000
     },
     "first": {
      "off": 21000,
      "peak": 26000
     }
    }
   },
   "DOH-JFK": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-JNB": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 22500,
      "peak": 26000
     },
     "business": {
      "off": 45000,
      "peak": 56500
     }
    }
   },
   "DOH-JRO": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "DOH-KGL": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "DOH-KTM": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     }
    }
   },
   "DOH-LAX": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-LCA": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 19500,
      "peak": 22500
     }
    }
   },
   "DOH-LGW": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 51500
     }
    }
   },
   "DOH-LHE": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 15000,
      "peak": 17500
     }
    }
   },
   "DOH-LHR": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 51500
     }
    }
   },
   "DOH-LIS": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "DOH-LOS": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 22500,
      "peak": 26000
     },
     "business": {
      "off": 45000,
      "peak": 56500
     }
    }
   },
   "DOH-LUN": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 22500,
      "peak": 26000
     },
     "business": {
      "off": 45000,
      "peak": 56500
     }
    }
   },
   "DOH-MAD": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "DOH-MAN": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     }
    }
   },
   "DOH-MED": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 7000,
      "peak": 8000
     },
     "first": {
      "off": 21000,
      "peak": 26000
     }
    }
   },
   "DOH-MEL": {
    "label": "Doha route",
    "prices": {
     "business": {
      "off": 70000,
      "peak": 84000
     }
    }
   },
   "DOH-MIA": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-MLE": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     }
    }
   },
   "DOH-MPM": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 22500,
      "peak": 26000
     },
     "business": {
      "off": 45000,
      "peak": 56500
     }
    }
   },
   "DOH-NBO": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     }
    }
   },
   "DOH-NRT": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 30000,
      "peak": 36000
     }
    }
   },
   "DOH-ORD": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-OSL": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 21500,
      "peak": 24500
     },
     "business": {
      "off": 43000,
      "peak": 54000
     }
    }
   },
   "DOH-PER": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     },
     "business": {
      "off": 70000,
      "peak": 84000
     }
    }
   },
   "DOH-PEW": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 15000,
      "peak": 17500
     }
    }
   },
   "DOH-PHL": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-PKX": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 25000,
      "peak": 30000
     }
    }
   },
   "DOH-PVG": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 30000,
      "peak": 36000
     }
    }
   },
   "DOH-RSI": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 7000,
      "peak": 8000
     },
     "first": {
      "off": 21000,
      "peak": 26000
     }
    }
   },
   "DOH-SEA": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-SEZ": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     }
    }
   },
   "DOH-SFO": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-SGN": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 25000,
      "peak": 30000
     },
     "business": {
      "off": 50000,
      "peak": 62500
     }
    }
   },
   "DOH-SIN": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 25000,
      "peak": 30000
     },
     "business": {
      "off": 50000,
      "peak": 60000
     }
    }
   },
   "DOH-TAS": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 19500
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "DOH-TFU": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 30000,
      "peak": 36000
     }
    }
   },
   "DOH-TRV": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 20000,
      "peak": 22500
     }
    }
   },
   "DOH-TUN": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   },
   "DOH-YUL": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-YYZ": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 35000,
      "peak": 42000
     }
    }
   },
   "DOH-ZNZ": {
    "label": "Doha route",
    "prices": {
     "economy": {
      "off": 17500,
      "peak": 20000
     },
     "business": {
      "off": 35000,
      "peak": 44000
     }
    }
   }
  },
  "notes": [
   "The whole one-way journey via Doha is priced on its total distance, so connecting is usually cheaper than with BA.",
   "Some Doha routes are zone priced; those use the observed saver price.",
   "Qatar publishes no peak calendar: the season is inferred from the price.",
   "Bands 10–12 are extrapolated.",
   "Prices observed on live seats.aero availability (Nov 2026) and cross-checked with aviosintelligence.com."
  ],
  "currency": "QAR",
  "website": "https://www.qatarairways.com/en/Privilege-Club.html",
  "color": "#8a1538"
 },
 {
  "id": "ay",
  "program": "finnair",
  "source": "finnair",
  "name": "Finnair Plus",
  "shortName": "Finnair",
  "carriers": [
   "AY"
  ],
  "hubs": [
   "HEL"
  ],
  "connectVia": [
   "HEL"
  ],
  "basis": "sector",
  "cabins": [
   "economy",
   "premium",
   "business"
  ],
  "bands": [
   {
    "label": "Zone 1",
    "min": 0,
    "max": 650,
    "prices": {
     "economy": {
      "off": 6500
     },
     "business": {
      "off": 10000
     }
    }
   },
   {
    "label": "Zone 2",
    "min": 651,
    "max": 1150,
    "prices": {
     "economy": {
      "off": 12000
     },
     "business": {
      "off": 18000
     }
    }
   },
   {
    "label": "Zone 3",
    "min": 1151,
    "max": 2000,
    "prices": {
     "economy": {
      "off": 13000
     },
     "business": {
      "off": 20000
     }
    }
   },
   {
    "label": "Zone 4",
    "min": 2001,
    "max": 2700,
    "prices": {
     "economy": {
      "off": 15000
     },
     "business": {
      "off": 25000
     }
    }
   },
   {
    "label": "Zone 5",
    "min": 2701,
    "max": 4000,
    "prices": {
     "economy": {
      "off": 28000
     },
     "premium": {
      "off": 42000
     },
     "business": {
      "off": 55000
     }
    }
   },
   {
    "label": "Zone 6",
    "min": 4001,
    "max": 5000,
    "prices": {
     "economy": {
      "off": 30000
     },
     "premium": {
      "off": 43500
     },
     "business": {
      "off": 62500
     }
    }
   },
   {
    "label": "Zone 7",
    "min": 5001,
    "max": 8000,
    "prices": {
     "economy": {
      "off": 30000
     },
     "premium": {
      "off": 43500
     },
     "business": {
      "off": 62500
     }
    }
   },
   {
    "label": "Zone 8",
    "min": 8001,
    "max": null,
    "prices": {
     "economy": {
      "off": 60000
     },
     "premium": {
      "off": 87000
     },
     "business": {
      "off": 125000
     }
    }
   }
  ],
  "overrides": {
   "BOO": "Zone 1",
   "CPH": "Zone 1",
   "GDN": "Zone 1",
   "GOT": "Zone 1",
   "KKN": "Zone 1",
   "OSL": "Zone 1",
   "RIX": "Zone 1",
   "ARN": "Zone 1",
   "TLL": "Zone 1",
   "TRD": "Zone 1",
   "UME": "Zone 1",
   "VNO": "Zone 1",
   "VBY": "Zone 1",
   "WAW": "Zone 1",
   "OUL": "Zone 1",
   "RVN": "Zone 1",
   "KTT": "Zone 1",
   "KUO": "Zone 1",
   "JOE": "Zone 1",
   "TKU": "Zone 1",
   "TMP": "Zone 1",
   "VAA": "Zone 1",
   "KAJ": "Zone 1",
   "KEM": "Zone 1",
   "IVL": "Zone 1",
   "KOK": "Zone 1",
   "MHQ": "Zone 1",
   "SVL": "Zone 1",
   "ENF": "Zone 1",
   "KAO": "Zone 1",
   "JYV": "Zone 1",
   "POR": "Zone 1",
   "ALF": "Zone 2",
   "AMS": "Zone 2",
   "BGO": "Zone 2",
   "BER": "Zone 2",
   "BLL": "Zone 2",
   "BRU": "Zone 2",
   "BUD": "Zone 2",
   "DUS": "Zone 2",
   "EDI": "Zone 2",
   "FRA": "Zone 2",
   "HAM": "Zone 2",
   "INN": "Zone 2",
   "KRK": "Zone 2",
   "URE": "Zone 2",
   "LJU": "Zone 2",
   "LHR": "Zone 2",
   "LGW": "Zone 2",
   "LCY": "Zone 2",
   "LUX": "Zone 2",
   "MAN": "Zone 2",
   "MUC": "Zone 2",
   "PRG": "Zone 2",
   "SZG": "Zone 2",
   "SVG": "Zone 2",
   "TOS": "Zone 2",
   "ZAG": "Zone 2",
   "ZRH": "Zone 2",
   "VIE": "Zone 2",
   "GZP": "Zone 3",
   "ALC": "Zone 3",
   "AYT": "Zone 3",
   "BCN": "Zone 3",
   "BLQ": "Zone 3",
   "CTA": "Zone 3",
   "CHQ": "Zone 3",
   "DUB": "Zone 3",
   "DBV": "Zone 3",
   "FAO": "Zone 3",
   "FLR": "Zone 3",
   "GVA": "Zone 3",
   "HER": "Zone 3",
   "LCA": "Zone 3",
   "LIS": "Zone 3",
   "MAD": "Zone 3",
   "AGP": "Zone 3",
   "PMI": "Zone 3",
   "MXP": "Zone 3",
   "LIN": "Zone 3",
   "NAP": "Zone 3",
   "NCE": "Zone 3",
   "CDG": "Zone 3",
   "ORY": "Zone 3",
   "KEF": "Zone 3",
   "RHO": "Zone 3",
   "FCO": "Zone 3",
   "JTR": "Zone 3",
   "SPU": "Zone 3",
   "SKG": "Zone 3",
   "TIA": "Zone 3",
   "TRN": "Zone 3",
   "VLC": "Zone 3",
   "VCE": "Zone 3",
   "VRN": "Zone 3",
   "LPA": "Zone 4",
   "ETM": "Zone 4",
   "FUE": "Zone 4",
   "ACE": "Zone 4",
   "FNC": "Zone 4",
   "TLV": "Zone 4",
   "TFS": "Zone 4",
   "DEL": "Zone 5",
   "DOH": "Zone 5",
   "DXB": "Zone 5",
   "BOM": "Zone 5",
   "BKK": "Zone 6",
   "ORD": "Zone 6",
   "DFW": "Zone 6",
   "CAN": "Zone 6",
   "HKG": "Zone 6",
   "HKT": "Zone 6",
   "MIA": "Zone 6",
   "JFK": "Zone 6",
   "SEA": "Zone 6",
   "ICN": "Zone 6",
   "PVG": "Zone 6",
   "YYZ": "Zone 6",
   "LAX": "Zone 7",
   "NGO": "Zone 7",
   "KIX": "Zone 7",
   "SIN": "Zone 7",
   "NRT": "Zone 7",
   "HND": "Zone 7",
   "MEL": "Zone 8"
  },
  "notes": [
   "Zone chart to/from Helsinki; same price all year (no peak).",
   "Unlisted airports fall back to the zone of a similar distance; connections via Helsinki are an estimate (sum of both zones).",
   "Published chart cross-checked with live seats.aero prices."
  ],
  "currency": "EUR",
  "website": "https://www.finnair.com/",
  "color": "#0b1560"
 }
];

export const PEAK_CALENDARS: PeakCalendar[] = [
 {
  "id": "ba",
  "name": "British Airways peak dates",
  "covers": [
   "2026-11-27",
   "2027-10-31"
  ],
  "peak": [
   [
    "2026-11-29",
    "2026-11-29"
   ],
   [
    "2026-12-12",
    "2026-12-13"
   ],
   [
    "2026-12-18",
    "2026-12-24"
   ],
   [
    "2026-12-26",
    "2027-01-03"
   ],
   [
    "2027-02-11",
    "2027-02-14"
   ],
   [
    "2027-02-18",
    "2027-02-22"
   ],
   [
    "2027-03-25",
    "2027-03-29"
   ],
   [
    "2027-04-02",
    "2027-04-04"
   ],
   [
    "2027-04-08",
    "2027-04-12"
   ],
   [
    "2027-04-29",
    "2027-05-03"
   ],
   [
    "2027-05-27",
    "2027-05-31"
   ],
   [
    "2027-06-04",
    "2027-06-06"
   ],
   [
    "2027-06-18",
    "2027-06-20"
   ],
   [
    "2027-06-25",
    "2027-06-27"
   ],
   [
    "2027-07-03",
    "2027-07-05"
   ],
   [
    "2027-07-09",
    "2027-07-12"
   ],
   [
    "2027-07-14",
    "2027-07-19"
   ],
   [
    "2027-07-21",
    "2027-08-31"
   ],
   [
    "2027-09-03",
    "2027-09-05"
   ],
   [
    "2027-09-10",
    "2027-09-12"
   ],
   [
    "2027-09-17",
    "2027-09-19"
   ],
   [
    "2027-09-24",
    "2027-09-26"
   ],
   [
    "2027-10-21",
    "2027-10-24"
   ],
   [
    "2027-10-28",
    "2027-10-31"
   ]
  ],
  "source": "Derived from live BA reward pricing on seats.aero"
 },
 {
  "id": "ib",
  "name": "Iberia peak dates",
  "covers": [
   "2026-11-27",
   "2027-10-31"
  ],
  "peak": [
   [
    "2026-12-03",
    "2026-12-04"
   ],
   [
    "2026-12-08",
    "2026-12-09"
   ],
   [
    "2026-12-18",
    "2026-12-24"
   ],
   [
    "2026-12-26",
    "2026-12-30"
   ],
   [
    "2027-01-01",
    "2027-01-07"
   ],
   [
    "2027-03-19",
    "2027-03-20"
   ],
   [
    "2027-03-24",
    "2027-03-29"
   ],
   [
    "2027-04-30",
    "2027-05-01"
   ],
   [
    "2027-05-03",
    "2027-05-03"
   ],
   [
    "2027-06-11",
    "2027-09-14"
   ],
   [
    "2027-10-08",
    "2027-10-09"
   ],
   [
    "2027-10-12",
    "2027-10-12"
   ],
   [
    "2027-10-29",
    "2027-10-31"
   ]
  ],
  "source": "Derived from live Iberia reward pricing on seats.aero"
 }
];

/** Own-metal nonstop routes seen on seats.aero, by program and hub. Missing routes are "unknown", not "not served". */
export const NETWORKS: Record<string, Record<string, string[]>> = {"british": {"LCY": ["BER", "EDI", "FLR", "GLA"], "LGW": ["ANU", "BGI", "BKK", "CMB", "CUN", "GLA", "ISB", "IVL", "KIN", "MCO", "MRU", "POS", "PUJ", "UVF", "YVR"], "LHR": ["ABV", "ABZ", "ACC", "ATL", "AUS", "BDA", "BER", "BGI", "BLR", "BNA", "BOM", "BOS", "BWI", "CAI", "CPT", "CVG", "DEL", "DFW", "EDI", "EWR", "EZE", "FLR", "FRA", "GIG", "GLA", "GRU", "HKG", "HND", "HYD", "IAD", "IAH", "INV", "JFK", "JNB", "JTR", "KUL", "LAS", "LAX", "LOS", "MAA", "MEX", "MIA", "MLE", "MSY", "NAS", "NBO", "ORD", "PDX", "PHL", "PHX", "PIT", "PVG", "SAN", "SCL", "SEA", "SFO", "SIN", "SJO", "STL", "TIV", "TOS", "TPA", "YUL", "YVR", "YYZ"]}, "iberia": {"MAD": ["BER", "BOD", "BOS", "DFW", "DSS", "EWR", "EZE", "FCO", "FOR", "GIG", "GRU", "GUA", "IAD", "JFK", "LAX", "LIM", "MCO", "MEX", "MIA", "MTY", "NRT", "ORD", "PTY", "REC", "SAL", "SDQ", "SFO", "SJO", "SJU", "TOS", "UIO", "YYZ"]}, "qatar": {"DOH": ["ABV", "ADD", "ADL", "AGP", "AKL", "ALA", "AMD", "AMM", "AMS", "ARN", "ATH", "ATL", "ATQ", "AUH", "BAH", "BCN", "BEG", "BER", "BEY", "BHX", "BKK", "BLR", "BNE", "BOM", "BOS", "BRU", "BUD", "CAI", "CAN", "CCJ", "CCU", "CDG", "CGK", "CKG", "CMB", "CMN", "COK", "CPH", "CPT", "CRK", "DAC", "DAM", "DAR", "DEL", "DFW", "DPS", "DUB", "DUS", "DXB", "EBB", "EBL", "EDI", "EVN", "FCO", "FRA", "GOX", "GVA", "GYD", "HAN", "HEL", "HGH", "HKG", "HKT", "HND", "HYD", "IAD", "IAH", "ICN", "ISB", "IST", "JED", "JFK", "JNB", "JRO", "KGL", "KHI", "KIX", "KTM", "KUL", "LAX", "LCA", "LGW", "LHE", "LHR", "LIS", "LOS", "LUN", "MAA", "MAD", "MAN", "MCT", "MED", "MEL", "MIA", "MLE", "MNL", "MPM", "MUC", "MUX", "MXP", "NBO", "NCE", "NRT", "ORD", "OSL", "OTP", "PER", "PEW", "PHL", "PKX", "PRG", "PVG", "RSI", "RUH", "SEA", "SEZ", "SFO", "SGN", "SHJ", "SIN", "SKT", "SLL", "SVO", "SYD", "TAS", "TFU", "TRV", "TUN", "VIE", "WAW", "YUL", "YYZ", "ZAG", "ZNZ", "ZRH"]}, "finnair": {"HEL": ["ARN", "BKK", "BUD", "CDG", "CPH", "DEL", "DFW", "FCO", "FRA", "HKG", "HKT", "HND", "ICN", "JFK", "KEF", "KIX", "LAX", "LCA", "LHR", "LIS", "LUX", "MIA", "MXP", "NGO", "NRT", "ORD", "OSL", "PRG", "PVG", "RVN", "SEA", "SIN", "WAW", "YYZ"]}};
