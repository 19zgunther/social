So social I want to add a new optional tab called "Workouts". 

# Goal:
Add a workout tracker where you can 'post' your workouts to your friends (workout groups) and people can see your stats.

Should be a workout tracker. Basics: I should be able to Start/Create or Edit a workout and add different workouts. 
Normally people will only create 1 workout per day, but they might add more (like a morning and night workout)

General: Many sets in an exercise, many exercises in a workout, each workout is a time frame (start and end time)


# Show Hide Tab Setting
By default user's should not see it, unless they enable it in the settings. 
This should be a setting stored with the user's account, not a localstorage variable.

# Workout Tab
Home should feature a big "Start workout" button, and when a workout is active it should have a "End workout" button on the home page
Header row next to "Workouts": fun animated border button to "Set your weight" / "Edit your weight ___lbs"
    Store weight in user_workout_profiles (1 row per user: weight + unit, default lbs)
Between the start/end control and the Activity heatmap, show a daily AI overview. Keep it visible even while a workout is active.
    No background / border on this section. Just the text.
    While it's loading, show the animated loader. Once it loads, typewriter it out.
        Replay the typewriter if I refresh the app entirely, but not if I just switch tabs back and forth.
    Title row + 2-4 suggestion bullets. Funny weekday pep talk, then actual metrics / what to train.
    Two AI prompts: 1 for the title (seed with KEYWORDS_TO_USE and example titles), 1 for the suggestions (aware of the catalog, can add extra ideas).
    Generate on demand, but at most twice a day / 12 hr cooldown. Store 1 row per title+suggestions. Only add, never delete; soft delete with deleted_at.
They should see some stats on the homepage:
    - Github style activity heatmap of the last 3 months (sitting above the Stats section)
        Stretch it across the card so it's wide. Month labels should be readable (Sep / Oct / etc), not cut off.
        Each square is a day, color is how many workouts they started that day
        0 = black, 1 = accent/2, 2 = accent*2/3, 3 = accent*3/4, 4 = accent, 5+ keep getting lighter
    - Number of exercises in the past month
    - Plot of max weight for each exercise over time (time range = yearly, 3monthly, monthly, or weekly, with unit being daily / workout)
Below metrics:
    Shared Card info:
        Cards should have a title and an overview of the workout, as well as a photo if provided
        Should have user's profile image in top left corner of the card (a bit bigger than the first pass)
        Show estimated calories burned for that workout (~ gross kcal)
            Need the workout owner's weight. CU MET formula: 0.0175 x MET x kg x minutes
            Running/biking: distance + time -> speed -> MET from the chart
            Lifting: reps + weight. Estimate minutes from reps/rest, pick MET, same formula
            Imprecise, but good enough for the cards
        Users should be able to react with emojis and like other people's workouts.
            Basically the same as the commenting & liking & emoji system for Post Sections
    Their workouts Cards (horizontal swipe through): be able to swipe through cards of all of their workouts
        From most recent / current to oldest. Ideally we don't load all to the user - only what's needed...
    Workout Group cards: For each workout group they're in, they should be able to see all workout cards for the entire group
        From most recent / current to oldest. Ideally we don't load all to the user - only what's needed...
Create group button:
    Should be able to create a new group. Should allow them to enter a name, and then invite participants (Friends of theirs - see how we do this in other features/tabs). Should be done in a modal.
    For each group row you're part of, you should see ... at the top next to it's name. 
        Clicking ... should open a modal where you can:
            invite or remove users (remove only if you're the owner)
            edit group name


# Core creating & editing workouts
Starting/Editing workouts:
    Should record start time when user clicks "Start workout", and record end time when user clicks "End workout", or if they don't after say 12hrs we'll just default to the last time they edited an exercise
        This start and end times should be user editable, but this isn't really that important
    Should be able to add exercises to my workout
    Should be able to add "sets" to exercises.
        For non-weight unit exercises, sets are just a count
        For weight unit activties, sets are a weight & a count
        For endurance/distance exercises, should be able to record a 'set' as a duration and distance
    Should be able to set a photo for the workout.

Example exercises without weight unit: 
    chinups, pushups, bodyweight squats, bodyweight lunges
Example exercises with weight units: 
    squats, deadlifts, curls, overhead press, bench press, inclined brench press, weighted lunges, farmer carries
Example of endurance exercises / non-standard:
    running, biking (duration & distance)

# Group Notifications & title generation
notification_preference per membership: "off" | "few" | "all" (default "all")
    off: no workout start/end pushes
    few: end-workout pushes only
    all: start + end pushes
When a user in the group starts or ends a workout, other accepted members get a push based on their preference (e.g. "<user> started a workout. getting big" or "<user> ended their workout and lifted <x> pounds")
Start/End Workout Notifications to other users, and to set the workout title:
    Start workout messsage ideas:
        "<user> is getting big", "<user> won't be small anymore", "<user> is getting hot", "<user> is pumping iron", "<user> is making themselves better", "<user> is fixing their depression NOW."
    End workout message ideas:
        "<user> <ran or biked or swam> <n> <unit distance>", "<user> picked up and put down <n> lbs", "<user> pumped <n> lbs", "<user> yeeted <n> lbs of metal around", "<user> got strong. Are you gonna pick up the slack?"
    For these workout messages, I want to use an LLM (openAI, inexpensive model) to take in the suggested/example messages.

    For generating notification for other user (recipiant), the LLM should receive: 
        - Start/End workout ideas & prompt explaining it's making a notification for another user
        - The user's full workout (if end), 
        - summary of how much the user ran or lifted, 
        - summary of the user's previous workout history (how many days in the last week, and how many days in the last month they worked out)
        - summary of the notification recipiant's previous workout history (how many days in the last week, and how many days in the last month they worked out)
    For generating title, the LLM should receive:
        - End workout ideas & prompt explaining
        - The user's full workout (if end), 
        - summary of how much the user ran or lifted, 
        - summary of the user's previous workout history (how many days in the last week, and how many days in the last month they worked out)
    The workout title should only be generated when the workout is ended.

# Data model / DB tables:
workout_group: // one per workout group
    id: uuid (key)
    created_by: uuid, fk
    created_at: datetime
    name: string

workout_group_membership: // relates users to workout groups, one per user in each group
    id: uuid (key)
    workout_group_id: uuid, fk
    user_id: uuid, fk
    invited_by: uuid, fk
    invited_at: datetime,
    accepted: bool // Set to false by default, True once they accept, or the row gets deleted if they reject / turn down the invitation
    accepted_at: datetime
    notification_preference: "off" | "few" | "all" // default "all"; few = end-workout only


workouts:
    id: uuid (key)
    user_id: uuid, fk
    started_at: datetime
    ended_at: datetime
    title: string // AI title 
    activity_data: JSON // object, where keys are activity names, and values are arrays of set data.
    photo_id: ID for image / S3 bucket upload - however we do photos
    comments_data: JSON // Basically the same as the commenting & liking & emoji system for Post Sections

workout_daily_overviews: // 1 row per generated title + suggestions
    id: uuid (key)
    user_id: uuid, fk
    created_at: datetime
    deleted_at: datetime // soft delete; reads ignore deleted rows
    title: string
    suggestions: JSON // string[] of 2-4 bullets

user_workout_profiles: // 1 row per user
    user_id: uuid (key, fk)
    weight: number
    weight_unit: "lbs" | "kg" // default lbs
    updated_at: datetime
