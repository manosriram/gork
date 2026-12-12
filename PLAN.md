The goal is to have a agentic harness similar to grok bot (https://grok.com/product/bot)
This will be a desktop application + mobile app (android). First desktop application is the priority, then the app. This entire setup is going to be inside a tailscale network.

What we are targetting is to have a agent which can help me with everyday tasks like emails, reminding me with things, etc.

We'll have one master bot, which will call/trigger respective bots if needed depending on the user's task/prompt. I should be able to create bots of different skillsets ie, when creating a bot i should be
able to specify its skillsets, name, etc. For the skillbots, there are multiple ways it can be triggered/called:
- From the master bot, if a specific skill is needed; the master bot will call the skillbots
- Manually chatting with the skillbots: I can chat with the skillbot like usual

Tech:
- The GUI will be written in native swift (plan on this, or let me know if there is better choice here)
- Backend in rust
- sqlite for db

Features:
- Machines: Add ability to connect to different machines (via tailscale)
- Themes: Ability to change themes (aesthetic and clean, dark and light themes)
- App notifications: The android app should ask for notifications permission and deliver important updates via notification
- Android abilities: The android app should have the ability to manage different system apps like messages, photos, etc... It should have complete access to anything on my phone
- Recurring tasks: The bots must remember any recurring tasks and execute them, have a record of each execution.
- Avatars: Each bot will have a unique fun avatar like grok bot does. (add screens)
- Browser tools: The bots will have many tools which includes browser tool which should work perfectly and fast as well. I should be able to book reservations, tickets, etc...
- Payments: The bots will have access to my cards (encrypted) which they will then use during payment (permission will be required from me). From the android app, if possible any OTPs, read it without permission
	and go through.

From model's perspective, we'll start with opencode-go specific models (exact model can be updated in the settings tab) and bots should be active and shouldn't ask for my permission for each and everything.
I expect the bots to go and just do the task however possible. Example, "Book tickets on 19th of this month" -> The bot should go, find the best seats on any available show, book it. But the main main goal is for the agent to be proactive and very easy for me to use with less friction.

Next steps:
- Plan and write it to gork.md
- Create design screens for each and every flow in the application. Keep the design aesthetic and high quality. UX should be user friendly and should be usable by anyone who doesnt know what agents are.
- Lets park android app for now, not a priority.
