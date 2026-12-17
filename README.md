# E-ED Helper
userscript to help skipping videos and answering questions in E-Education website. 
[CLICK HERE](https://github.com/Real10IQs/e-ed-helper/releases) </br>
> for those that use auto-loader, you can click 'Allow' to for version fetching or if you don't want to allow it. that's fine too!

### AI DISCLAIMER
AI is used for debugging APIs, designing UI and researching approach. </br>
***THIS DOES USE LOCAL AI TO ANSWER QUESTION, AI RUN ON YOUR COMPUTER ONLY.***

## How to use
1. Install Tampermonkey or any userscript loader.
2. Make sure userscript is allow on that extension. If you're not sure, take a look at [this video](https://youtu.be/6joEzvKLpzo).
3. Install [this script](https://raw.githubusercontent.com/Real10IQs/e-ed-helper/refs/heads/main/e-ed_autoloader.js) in your userscript.
4. After installed the script, go to [e-ed](https://e-ed.e-tech.ac.th) and click "Always Allow". (if no pop up is shown, that's fine too.)
5. If you see some kind of dashboard. You are good to go.
6. Before you go ahead and click Auto-Complete button on bottom right. You might want to see options under [Options](#options) section.
7. If you're done with options, You can go ahead and hit Auto-Complete button to let your script start working.
8. Script will cycle through every lessons without assistance. so you are free to do whatever you want.
9. Keep in mind that Youtube video might not load if you minimized your window so don't do that.
10. And don't worry about low score, most of the time script you handle those just fine. _(with some exceptions, those don't have anything to do with my script.)_

## Options
### AI
1. 1.7B (~1.4GB)
- Use this when "WASM" is shown in your dashboard, Models tab. This doesn't take too much resources and should do fine with most questions.
2. 4B (~2.49 GB) _Recommended_
- Use this when "WEBGPU" is shown in your dashboard, Models tab. This model will get more score that 1.7B but take more resources _(not by much)_. Sometime this model can answer slower than 1.7B but I highly recommended using this if you can.
3. No AI
- Use this when you really can't afford using local AI, this will require you to have answer data for that quiz. Either from someone else or from external AI. See [History](#history) section for more info.
### History
1. Save option
- When on, every attempt on quiz will be save on your PC. Which you can export by clicking on either **Export Passed** or **Export**.
2. Redo option
- When on, script will not skip already pass lesson/video/quiz. You may use this when you want your local AI to get new history for your friends.
3. Export AI & Import
- When done fetching quiz data, You will have an option to export that question to AI. Which script will give you a json file for you to send that to your favorite AI. Then you can click on Import to import data from external sources. This accept both zip file and json file.
4. Clear
- This remove all history, In case you don't need it.

## Advanced / Fork / How it work
1. Script intercept API calls from the website. Which may change in the future. You can see those APIs structure inside Network tabs on your browser. Use that to fix the script if needed.
2. Some data may come from html itself.
3. Currently, Video is watch by sending pause video API every 10s. If in the future, website is change. You might need to find a new approach for this.
4. For quiz, first it intercept quiz data from API and send those to local AI. but also get quiz data from html as well. So as long as the website doesn't change too much. This will continue working just fine. _(I hope)_
