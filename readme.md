# Denon Receiver Control for Stream Deck

A Stream Deck plugin that provides network control of Denon/Marantz receivers with HEOS support.

## Features

- **Volume Control**: Display and adjust volume levels, with mute/unmute functionality
  - Works with both standard Stream Deck buttons and Stream Deck+ dials
  - Shows real-time volume level on dials
  - Visual feedback for mute state

- **Power Control**: Turn your receiver on/off with visual power state feedback

- **Input Source Selection**: Quick access to switch between input sources
  - Supports standard Denon/Marantz input sources

- **Multi-Zone Support**: Control Main Zone and Zone 2 independently for actions that support zones

## Requirements

- Stream Deck Software 6.4 or later
- macOS 10.15 or later
- Windows 10 or later
- Denon or Marantz receiver with HEOS support
- Receiver must be on the same network as your computer

## Installation

### Download and install locally
1. Download the latest release from -> [here](https://github.com/mthiel/stream-deck-denon-receiver/releases/latest) <-
2. Double-click the downloaded file to install
3. Stream Deck software will automatically install the plugin

## Usage

1. Add any of the receiver control actions to your Stream Deck
2. When first configuring an action:
   - The plugin will automatically search for compatible receivers on your network
   - Select your receiver from the dropdown list
   - Choose the zone you want to control
   - Configure action-specific settings

### Available Actions

#### Volume Control
- Use as a button to toggle mute or set specific volume levels
- On Stream Deck+: 
  - Turn dial to adjust volume
  - Push/touch to toggle mute
  - Shows current volume level on dial display

#### Dynamic Volume Control
- Available as a button to cycle through each state
- Shows the current state of the feature from the receiver

#### Power Control
- Toggle power state
- Explicitly set power on or off
- Visual feedback shows current power state

#### Input Source Control
- Quick selection of input sources

#### Play Stream
1. Add one **Play Stream** button and select your receiver in its settings.
2. Expand receiver sources and folders in the settings panel, then click a playable stream's name. The selected stream and its folder path are bold.
3. Press the button to play that selection on the receiver. Add more buttons for other streams.

A green play badge indicates that the selected stream is playing. The status is checked approximately every five seconds; the badge may be unavailable when a service does not report a matching stream identifier.

The saved stream's folder path opens automatically. For selections made before path saving was added, expand the folders and select the stream again once.

Paginated folders and Favorites are loaded in full when the service honors range requests. If it repeats a page instead, browsing reports an error rather than showing an incomplete list. HEOS does not support pagination at other source roots, so those lists are limited to what the service returns.

The button shows the selected stream's artwork when available; otherwise it uses the default icon. A custom icon set in Stream Deck takes precedence.

Music services must be configured in the HEOS app. Availability and browsing depend on the service and receiver; some services, including Spotify, do not support HEOS CLI browsing. Playback targets the receiver's HEOS player, not a separately selected zone. If the receiver or saved content changes, select the stream again.

## Development

This plugin is built using:
- Node.js 20
- Stream Deck SDK v2
- @elgato/streamdeck node module

To build from source:

```
npm install
npm run build
npm run pack
```

For development with auto-reload:

```
npm install
npm run watch
```

## Troubleshooting

If your receiver isn't detected:
1. Ensure your receiver has HEOS support and is enabled (You do not need to be logged into HEOS though)
3. Verify your receiver is on the same LAN segment as your computer
4. Check that no firewall is blocking network discovery
5. Try refreshing the receiver list in the action settings
