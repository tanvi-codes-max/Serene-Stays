# Serene Stays

**Live demo:** [serene-stays-swart.vercel.app](https://serene-stays-swart.vercel.app)

Serene Stays is a demo hotel search and booking app built with React, Node.js, Express, and MongoDB.

## Features

- Search stays by destination and dates, view property details, and check room availability.
- See nightly rates with weekend and seasonal pricing.
- Reserve rooms with MongoDB transactions and a unique room-night index to prevent double-bookings.
- Confirm or cancel a booking; cancellation releases its reserved room nights.

## Requirements

- Node.js 20.19 or later and npm
- MongoDB running as a replica set (MongoDB Atlas works)

## Run locally

Install the dependencies:

```bash
npm install
npm install --prefix client
npm install --prefix server
```

Copy `server/.env.example` to `server/.env` and set `MONGO_URI` to your replica set connection string. The API requires a working MongoDB connection and will not start without one.

Start the frontend and API:

```bash
npm run dev
```

Open `http://localhost:5173`. The API runs at `http://localhost:5000`.

Hotel and price data is for demonstration. The app does not process payments.
